//! `MeshService` / `MeshPool` from `client/js/render/mesh-service.js` — the
//! portable core of the mesh worker layer.
//!
//! What is ported: the message state machine (`init` → `ready`, `options`,
//! `build` → `built` / `empty`), the exact reply key order, the "build before
//! init emits nothing" rule, the pending-options handoff, and `MeshPool`'s
//! least-busy routing with its tie-break.
//!
//! What is **not** ported, because it is host behaviour and faking it would be
//! a different program: `Worker`/`platform().createWorker`, `postMessage` with
//! transfer lists (detaching the five layer buffers), `setTimeout` and the
//! 8 ms drain budget of `LocalMeshWorker`, `Date.now()` (so `ms` is a caller
//! parameter), `console.error`, and `MeshPool.init`'s promise (the caller owns
//! the `pending` count; `init_done` models the decrement).
//!
//! `client/js/render/mesh-worker.js` itself is three lines of worker plumbing
//! (`new MeshService(self.postMessage)`) and has no portable content.

/// The subset of the JS `mesher.options` object the worker messages carry
/// (`game.js` sends `{ lodFastLeaves, fancy, smooth, alt, biomeBlendRadius }`).
/// `None` means "not mentioned", so merging leaves the mesher's default alone.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Options {
    pub fancy: Option<bool>,
    pub smooth: Option<u8>,
    pub alt: Option<bool>,
    pub biome_blend_radius: Option<u8>,
    pub lod_fast_leaves: Option<bool>,
}

impl Options {
    /// `Object.assign(target, other)`: only mentioned keys are overwritten.
    pub fn merge(&mut self, other: &Options) {
        if other.fancy.is_some() {
            self.fancy = other.fancy;
        }
        if other.smooth.is_some() {
            self.smooth = other.smooth;
        }
        if other.alt.is_some() {
            self.alt = other.alt;
        }
        if other.biome_blend_radius.is_some() {
            self.biome_blend_radius = other.biome_blend_radius;
        }
        if other.lod_fast_leaves.is_some() {
            self.lod_fast_leaves = other.lod_fast_leaves;
        }
    }
}

/// One `build` message. `x, y, z` are the section coordinates, echoed back
/// verbatim (the JS replies with `sl.x/sl.y/sl.z`, not the mesher's).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BuildRequest {
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub gen: u32,
    pub token: u32,
    pub lod: bool,
}

/// What `buildSection` returns: the five layer byte lengths plus `vis` and
/// `lod`. The bytes themselves live in the caller's buffers; the message only
/// carries the arrays.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Layers {
    pub solid: usize,
    pub cutout_mipped: usize,
    pub cutout: usize,
    pub translucent: usize,
    pub tripwire: usize,
    pub vis: [u8; 6],
    pub lod: bool,
}

/// A posted message. `Ready` is `{type:'ready'}`; `Empty` is the
/// `{...head, empty:true}` reply (no layers, and deliberately **no `lod`
/// key**); `Built` is `{...head, ...res}`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reply {
    Ready,
    Empty {
        x: i32,
        y: i32,
        z: i32,
        gen: u32,
        token: u32,
        ms: u32,
    },
    Built {
        x: i32,
        y: i32,
        z: i32,
        gen: u32,
        token: u32,
        ms: u32,
        layers: Layers,
    },
}

impl Reply {
    /// The exact JS key order, so a driver can compare strings:
    ///
    /// * `built`: `type, x, y, z, gen, token, ms, solid, cutoutMipped, cutout,
    ///   translucent, tripwire, vis, lod`
    /// * `empty`: `type, x, y, z, gen, token, ms, empty`
    /// * `ready`: `type`
    ///
    /// `vis` is the six-element `Uint8Array` the JS structured-clones.
    pub fn to_json(&self) -> String {
        match self {
            Reply::Ready => "{\"type\":\"ready\"}".to_string(),
            Reply::Empty {
                x,
                y,
                z,
                gen,
                token,
                ms,
            } => format!(
                "{{\"type\":\"built\",\"x\":{x},\"y\":{y},\"z\":{z},\"gen\":{gen},\"token\":{token},\"ms\":{ms},\"empty\":true}}"
            ),
            Reply::Built {
                x,
                y,
                z,
                gen,
                token,
                ms,
                layers,
            } => {
                // One JSON line in the JS insertion order. Built by hand rather
                // than with one `format!` literal so no source indentation can
                // leak into the reply.
                let mut s = String::with_capacity(192);
                s.push_str("{\"type\":\"built\"");
                s.push_str(&format!(",\"x\":{x},\"y\":{y},\"z\":{z}"));
                s.push_str(&format!(",\"gen\":{gen},\"token\":{token},\"ms\":{ms}"));
                s.push_str(&format!(",\"solid\":{}", layers.solid));
                s.push_str(&format!(",\"cutoutMipped\":{}", layers.cutout_mipped));
                s.push_str(&format!(",\"cutout\":{}", layers.cutout));
                s.push_str(&format!(",\"translucent\":{}", layers.translucent));
                s.push_str(&format!(",\"tripwire\":{}", layers.tripwire));
                s.push_str(&format!(
                    ",\"vis\":[{},{},{},{},{},{}]",
                    layers.vis[0],
                    layers.vis[1],
                    layers.vis[2],
                    layers.vis[3],
                    layers.vis[4],
                    layers.vis[5]
                ));
                s.push_str(&format!(",\"lod\":{}", layers.lod));
                s.push('}');
                s
            }
        }
    }
}

/// `MeshService` without the `Mesher` it owns: the state machine only.
///
/// JS: `constructor(post) { this.mesher = null; this.pendingOptions = null; }`.
/// The mesher is the caller's, reached through the `build` closure, which
/// returns `None` for the JS `null`/thrown path (a `catch` leaves `res = null`,
/// so an error becomes `empty:true` rather than propagating).
pub struct Service {
    initialized: bool,
    options: Options,
    pending_options: Option<Options>,
}

impl Default for Service {
    fn default() -> Self {
        Self::new()
    }
}

impl Service {
    pub fn new() -> Self {
        Self {
            initialized: false,
            options: Options::default(),
            pending_options: None,
        }
    }

    /// `case 'options'`. Before `init` the message is **stashed, not merged**
    /// (`this.pendingOptions = msg.options`), so the last pre-init `options`
    /// wins. After `init` it merges and clears the per-state model cache; the
    /// cache itself belongs to the mesher, so the caller does that.
    pub fn handle_options(&mut self, o: &Options) {
        if self.initialized {
            self.options.merge(o);
        } else {
            self.pending_options = Some(*o);
        }
    }

    /// `case 'init'`: `opts` is first `this.mesher ? this.mesher.options :
    /// this.pendingOptions`, then `Object.assign(mesher.options, opts)` on the
    /// fresh mesher. The live options survive a re-init; a pre-init `options`
    /// message is applied once here.
    ///
    /// Returns the `{type:'ready'}` reply the JS posts synchronously.
    pub fn handle_init(&mut self, o: Option<&Options>) -> Reply {
        if let Some(o) = o {
            self.options.merge(o);
        }
        if let Some(p) = self.pending_options.take() {
            self.options.merge(&p);
        }
        self.initialized = true;
        Reply::Ready
    }

    /// `case 'build'`. `None` means the message is ignored (build before init
    /// posts nothing at all). `ms` is the caller's `Date.now()` delta.
    pub fn handle_build(
        &mut self,
        req: &BuildRequest,
        ms: u32,
        build: &mut dyn FnMut(&BuildRequest) -> Option<Layers>,
    ) -> Option<Reply> {
        if !self.initialized {
            return None;
        }
        Some(match build(req) {
            None => Reply::Empty {
                x: req.x,
                y: req.y,
                z: req.z,
                gen: req.gen,
                token: req.token,
                ms,
            },
            Some(layers) => Reply::Built {
                x: req.x,
                y: req.y,
                z: req.z,
                gen: req.gen,
                token: req.token,
                ms,
                layers,
            },
        })
    }

    pub fn options(&self) -> Options {
        self.options
    }

    pub fn initialized(&self) -> bool {
        self.initialized
    }
}

/// `MeshPool`'s routing, without the workers: `busy` is the same per-worker
/// counter (`w.busy = 0`, `busy++` on a build, `busy--` on any `built`).
pub struct Pool {
    pub busy: Vec<i32>,
}

impl Pool {
    pub fn new(workers: usize) -> Self {
        Self {
            busy: vec![0; workers],
        }
    }

    pub fn size(&self) -> usize {
        self.busy.len()
    }

    /// `postMessage(build)`: least busy, ties to the lowest index (the JS scan
    /// uses strict `<`, so the first worker wins a tie). `None` for an empty
    /// pool, which the JS only avoids through its `LocalMeshWorker` fallback.
    pub fn pick(&mut self) -> Option<usize> {
        let mut best = 0;
        for i in 1..self.busy.len() {
            if self.busy[i] < self.busy[best] {
                best = i;
            }
        }
        let b = self.busy.get_mut(best)?;
        *b += 1;
        Some(best)
    }

    /// A `built` reply arrived from worker `i` (`w.busy--`, before forwarding).
    /// The JS counter can go negative if a reply arrives unsolicited; so can
    /// this one.
    pub fn on_built(&mut self, i: usize) {
        if let Some(b) = self.busy.get_mut(i) {
            *b -= 1;
        }
    }

    /// Non-build messages are broadcast to every worker, in index order.
    pub fn broadcast(&self) -> Vec<usize> {
        (0..self.busy.len()).collect()
    }

    /// `init()`'s ready counter: `pending` starts at the worker count and
    /// resolves when it reaches zero. The caller decrements on each `ready`.
    pub fn init_pending(&self) -> usize {
        self.busy.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req() -> BuildRequest {
        BuildRequest {
            x: 3,
            y: -2,
            z: 7,
            gen: 11,
            token: 42,
            lod: false,
        }
    }

    fn layers() -> Layers {
        Layers {
            solid: 120,
            cutout_mipped: 40,
            cutout: 0,
            translucent: 80,
            tripwire: 0,
            vis: [63, 1, 2, 4, 8, 16],
            lod: false,
        }
    }

    #[test]
    fn build_before_init_is_ignored() {
        let mut s = Service::new();
        let mut called = false;
        let r = s.handle_build(&req(), 5, &mut |_| {
            called = true;
            Some(layers())
        });
        assert!(r.is_none(), "the JS posts nothing for a pre-init build");
        assert!(!called, "the mesher must not run");
    }

    #[test]
    fn options_before_init_are_applied_at_init_and_the_last_one_wins() {
        let mut s = Service::new();
        s.handle_options(&Options {
            smooth: Some(0),
            ..Options::default()
        });
        s.handle_options(&Options {
            fancy: Some(false),
            ..Options::default()
        });
        assert_eq!(s.options(), Options::default(), "stashed, not merged");
        assert_eq!(s.handle_init(None), Reply::Ready);
        // Only the second pre-init message survives (`pendingOptions = msg.options`).
        assert_eq!(
            s.options(),
            Options {
                fancy: Some(false),
                ..Options::default()
            }
        );
    }

    #[test]
    fn live_options_survive_reinit_and_later_messages_merge() {
        let mut s = Service::new();
        s.handle_init(None);
        s.handle_options(&Options {
            smooth: Some(2),
            ..Options::default()
        });
        s.handle_init(None);
        assert_eq!(s.options().smooth, Some(2));
        s.handle_options(&Options {
            alt: Some(false),
            ..Options::default()
        });
        assert_eq!(s.options().smooth, Some(2));
        assert_eq!(s.options().alt, Some(false));
    }

    #[test]
    fn built_reply_json_has_the_js_key_order() {
        let mut s = Service::new();
        s.handle_init(None);
        let r = s.handle_build(&req(), 3, &mut |_| Some(layers())).unwrap();
        assert_eq!(
            r.to_json(),
            "{\"type\":\"built\",\"x\":3,\"y\":-2,\"z\":7,\"gen\":11,\"token\":42,\"ms\":3,\
             \"solid\":120,\"cutoutMipped\":40,\"cutout\":0,\"translucent\":80,\"tripwire\":0,\
             \"vis\":[63,1,2,4,8,16],\"lod\":false}"
        );
    }

    #[test]
    fn empty_reply_has_no_lod_key_and_echoes_the_request() {
        let mut s = Service::new();
        s.handle_init(None);
        let mut r = req();
        r.lod = true;
        let reply = s.handle_build(&r, 0, &mut |_| None).unwrap();
        assert_eq!(
            reply.to_json(),
            "{\"type\":\"built\",\"x\":3,\"y\":-2,\"z\":7,\"gen\":11,\"token\":42,\"ms\":0,\"empty\":true}"
        );
        // A built reply for an empty layer still carries `lod`.
        let empty = Layers {
            solid: 0,
            cutout_mipped: 0,
            cutout: 0,
            translucent: 0,
            tripwire: 0,
            vis: [0; 6],
            lod: true,
        };
        let reply = s.handle_build(&r, 0, &mut |_| Some(empty)).unwrap();
        assert!(reply
            .to_json()
            .ends_with("\"vis\":[0,0,0,0,0,0],\"lod\":true}"));
    }

    #[test]
    fn ready_json() {
        assert_eq!(Reply::Ready.to_json(), "{\"type\":\"ready\"}");
    }

    #[test]
    fn pool_picks_the_least_busy_and_breaks_ties_low() {
        let mut p = Pool::new(3);
        assert_eq!(p.pick(), Some(0));
        assert_eq!(p.pick(), Some(1));
        assert_eq!(p.pick(), Some(2));
        assert_eq!(p.pick(), Some(0));
        p.on_built(1);
        p.on_built(2);
        assert_eq!(p.pick(), Some(1));
        // Out-of-order completions still route to the least busy worker: after
        // worker 0 finishes, worker 2 (busy 0) is the only idle one.
        p.on_built(0);
        assert_eq!(p.pick(), Some(2));
        // All three now have busy 1, so the tie goes to the lowest index.
        assert_eq!(p.pick(), Some(0));
        assert_eq!(p.broadcast(), vec![0, 1, 2]);
        assert_eq!(p.init_pending(), 3);
    }

    #[test]
    fn empty_pool_has_no_worker_to_pick() {
        let mut p = Pool::new(0);
        assert_eq!(p.pick(), None);
        assert_eq!(p.init_pending(), 0);
    }
}
