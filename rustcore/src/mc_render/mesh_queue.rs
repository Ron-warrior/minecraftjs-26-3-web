//! `MeshBuildQueue` from `client/js/render/mesh-build-queue.js` — the
//! nearest-first build queue.
//!
//! The JS uses a hand-written array heap, not a library one, and the order it
//! produces depends on its exact comparisons: equal priorities never move
//! (every comparison is strict), and `add` stops at a parent that is only
//! *equal*. `std::collections::BinaryHeap` compares whatever else is in the
//! element, so it pops ties in a different order; the array algorithm is
//! therefore translated line for line, including the constructor's bottom-up
//! `for (i = (len >> 1) - 1; i >= 0; i--) siftDown(i, heap[i])` heapify.
//!
//! The dirty set is not stored: `pop` takes the `dirty.has(key)` predicate, so
//! the queue holds no borrowed state and the wasm ABI can supply its own.

use std::collections::HashSet;

/// One queue entry: the dirty-section key plus its section coordinates, the
/// `[key, cx, sy, cz]` tuple the JS queue stores.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Entry {
    pub key: i64,
    pub cx: i32,
    pub sy: i32,
    pub cz: i32,
}

/// One heap item: the priority and its entry, the JS `[d, entry]` pair.
#[derive(Clone, Copy, Debug)]
struct Item {
    d: f64,
    entry: Entry,
}

/// Nearest-first build queue (`MeshBuildQueue`).
pub struct MeshBuildQueue {
    x: f64,
    y: f64,
    z: f64,
    radius: i32,
    cx: i32,
    cz: i32,
    anchor: [i32; 3],
    heap: Vec<Item>,
    queued: HashSet<i64>,
}

impl MeshBuildQueue {
    /// `new MeshBuildQueue(dirty, x, y, z, radius)`: `within` is
    /// `dirty.within(floor(x), floor(z), radius)` in its own iteration order.
    pub fn new(within: &[Entry], x: f64, y: f64, z: f64, radius: i32) -> Self {
        let cx = x.floor() as i32;
        let cz = z.floor() as i32;
        let anchor = [x.floor() as i32, y.floor() as i32, z.floor() as i32];
        let mut q = Self {
            x,
            y,
            z,
            radius,
            cx,
            cz,
            anchor,
            heap: Vec::with_capacity(within.len()),
            queued: HashSet::with_capacity(within.len()),
        };
        for &entry in within {
            q.heap.push(Item {
                d: distance(x, y, z, entry),
                entry,
            });
            q.queued.insert(entry.key);
        }
        // Heapify a fresh range in linear time; individual changes stay
        // logarithmic. Descending index order, `heap[i]` read before the sift.
        for i in (0..(q.heap.len() >> 1)).rev() {
            let item = q.heap[i];
            q.sift_down(i, item);
        }
        q
    }

    /// `matches(x, y, z, radius)`: identity on the radius and the *floored*
    /// anchor, so moving inside one section keeps the queue (and its stale
    /// distances) alive.
    pub fn matches(&self, x: f64, y: f64, z: f64, radius: i32) -> bool {
        self.radius == radius
            && self.anchor[0] == x.floor() as i32
            && self.anchor[1] == y.floor() as i32
            && self.anchor[2] == z.floor() as i32
    }

    /// `add(entry)`: ignored when already queued or outside the horizontal
    /// radius. There is deliberately **no vertical bound** — the JS only tests
    /// `|cx - cx0|` and `|cz - cz0|`.
    pub fn add(&mut self, entry: Entry) {
        if self.queued.contains(&entry.key)
            || (entry.cx - self.cx).abs() > self.radius
            || (entry.cz - self.cz).abs() > self.radius
        {
            return;
        }
        let item = Item {
            d: distance(self.x, self.y, self.z, entry),
            entry,
        };
        self.queued.insert(entry.key);
        let mut i = self.heap.len();
        self.heap.push(item);
        // Sift up while the parent is strictly farther.
        while i > 0 {
            let p = (i - 1) >> 1;
            if self.heap[p].d <= item.d {
                break;
            }
            self.heap[i] = self.heap[p];
            i = p;
        }
        self.heap[i] = item;
    }

    /// `pop()`: take the top, move the tail into its place, then skip entries
    /// that are no longer dirty. `None` when the queue is exhausted.
    pub fn pop(&mut self, is_dirty: &dyn Fn(i64) -> bool) -> Option<Entry> {
        while !self.heap.is_empty() {
            let top = self.heap[0];
            let tail = self.heap.pop().expect("heap is non-empty");
            if !self.heap.is_empty() {
                self.sift_down(0, tail);
            }
            self.queued.remove(&top.entry.key);
            if is_dirty(top.entry.key) {
                return Some(top.entry);
            }
        }
        None
    }

    /// `siftDown(i, item)`: left child unless the right one is strictly
    /// nearer; stop at a child that is equal or farther; place at the end.
    fn sift_down(&mut self, mut i: usize, item: Item) {
        let len = self.heap.len();
        while i * 2 + 1 < len {
            let mut c = i * 2 + 1;
            if c + 1 < len && self.heap[c + 1].d < self.heap[c].d {
                c += 1;
            }
            if self.heap[c].d >= item.d {
                break;
            }
            self.heap[i] = self.heap[c];
            i = c;
        }
        self.heap[i] = item;
    }

    /// Entries currently queued (including ones already popped from `dirty`).
    pub fn len(&self) -> usize {
        self.heap.len()
    }

    pub fn is_empty(&self) -> bool {
        self.heap.is_empty()
    }

    /// The internal heap in array order, `(distance, key)` — for tests and the
    /// ABI's dump export. A pop-order match with a wrong internal array means
    /// the tie handling is wrong even though the sequence looked right.
    pub fn heap(&self) -> Vec<(f64, i64)> {
        self.heap.iter().map(|i| (i.d, i.entry.key)).collect()
    }
}

/// `dx*dx + dy*dy*.5 + dz*dz` with `dx = cx + .5 - x` and so on: vertical
/// distance counts half, and the term order is the JS's left-to-right.
#[inline]
fn distance(x: f64, y: f64, z: f64, e: Entry) -> f64 {
    let dx = f64::from(e.cx) + 0.5 - x;
    let dy = f64::from(e.sy) + 0.5 - y;
    let dz = f64::from(e.cz) + 0.5 - z;
    dx * dx + dy * dy * 0.5 + dz * dz
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(key: i64, cx: i32, sy: i32, cz: i32) -> Entry {
        Entry { key, cx, sy, cz }
    }

    fn all_dirty(_: i64) -> bool {
        true
    }

    fn drain(q: &mut MeshBuildQueue) -> Vec<i64> {
        let mut out = Vec::new();
        while let Some(e) = q.pop(&all_dirty) {
            out.push(e.key);
        }
        out
    }

    #[test]
    fn empty_queue_pops_nothing() {
        let mut q = MeshBuildQueue::new(&[], 0.5, 0.5, 0.5, 8);
        assert!(q.is_empty());
        assert_eq!(q.pop(&all_dirty), None);
    }

    #[test]
    fn nearest_first() {
        let entries = [
            entry(1, 4, 0, 0),
            entry(2, 0, 0, 0),
            entry(3, 2, 0, 0),
            entry(4, 8, 0, 0),
        ];
        let mut q = MeshBuildQueue::new(&entries, 0.5, 0.5, 0.5, 8);
        // Distances: key 2 = 0, key 3 = 2.25, key 1 = 12.25, key 4 = 56.25.
        assert_eq!(drain(&mut q), vec![2, 3, 1, 4]);
    }

    #[test]
    fn ties_pop_the_js_order_not_insertion_or_key_order() {
        // The four cells around the anchor point are all exactly 0.5 away, so
        // every comparison in the heap is a tie. `siftDown`'s strict `>=`
        // leaves the heap in insertion order, but `pop`'s tail swap does not:
        // the JS pops 5,2,3,4 (verified against the real module). Neither
        // insertion order nor key order — that is why the array algorithm is
        // translated instead of using `BinaryHeap`.
        let entries = [
            entry(5, 1, 0, 1),
            entry(4, 0, 0, 1),
            entry(3, 1, 0, 0),
            entry(2, 0, 0, 0),
        ];
        let mut q = MeshBuildQueue::new(&entries, 1.0, 0.5, 1.0, 8);
        let d: Vec<f64> = entries
            .iter()
            .map(|e| distance(1.0, 0.5, 1.0, *e))
            .collect();
        assert!(d.iter().all(|v| *v == d[0]), "distances must tie: {d:?}");
        assert_eq!(drain(&mut q), vec![5, 2, 3, 4]);
    }

    #[test]
    fn vertical_distance_is_halved() {
        // Same horizontal offset, one block up: dy*dy*0.5 = 0.125 < dx*dx = 0.25.
        let entries = [entry(1, 2, 0, 1), entry(2, 1, 1, 1)];
        let mut q = MeshBuildQueue::new(&entries, 1.0, 0.5, 1.0, 8);
        assert_eq!(drain(&mut q), vec![2, 1]);
    }

    #[test]
    fn add_guards() {
        let mut q = MeshBuildQueue::new(&[], 0.5, 0.5, 0.5, 2);
        q.add(entry(1, 1, 0, 1));
        q.add(entry(1, 1, 0, 1)); // already queued
        q.add(entry(2, 9, 0, 1)); // |cx - 0| = 9 > 2
        q.add(entry(3, 1, 40, 1)); // no vertical bound: accepted
        assert_eq!(q.len(), 2);
        assert_eq!(drain(&mut q), vec![1, 3]);
    }

    #[test]
    fn pop_skips_entries_that_are_no_longer_dirty() {
        let entries = [entry(1, 0, 0, 0), entry(2, 1, 0, 0), entry(3, 2, 0, 0)];
        let mut q = MeshBuildQueue::new(&entries, 0.5, 0.5, 0.5, 8);
        let live = |k: i64| k != 2;
        assert_eq!(q.pop(&live).map(|e| e.key), Some(1));
        assert_eq!(q.pop(&live).map(|e| e.key), Some(3));
        assert_eq!(q.pop(&live).map(|e| e.key), None);
    }

    #[test]
    fn popped_keys_can_be_added_again() {
        let mut q = MeshBuildQueue::new(&[entry(7, 0, 0, 0)], 0.5, 0.5, 0.5, 8);
        assert_eq!(q.pop(&all_dirty).map(|e| e.key), Some(7));
        q.add(entry(7, 0, 0, 0));
        assert_eq!(q.len(), 1);
    }

    #[test]
    fn matches_uses_the_floored_anchor() {
        let q = MeshBuildQueue::new(&[], 10.5, 3.5, -2.5, 8);
        assert!(q.matches(10.9, 3.1, -2.1, 8));
        assert!(!q.matches(11.0, 3.5, -2.5, 8)); // next section
        assert!(!q.matches(10.5, 3.5, -2.5, 7)); // radius changed
    }

    #[test]
    fn heap_array_order_is_the_js_one() {
        // Bottom-up heapify with strict comparisons: the nearest ends on top
        // and equal siblings never swap.
        let entries = [
            entry(1, 4, 0, 0),
            entry(2, 0, 0, 0),
            entry(3, 2, 0, 0),
            entry(4, 9, 0, 0),
            entry(5, 1, 0, 0),
        ];
        let q = MeshBuildQueue::new(&entries, 0.5, 0.5, 0.5, 8);
        let keys: Vec<i64> = q.heap().iter().map(|(_, k)| *k).collect();
        assert_eq!(keys[0], 2, "nearest entry must be on top");
        assert_eq!(keys.len(), 5);
        // The exact array the JS builds: [2, 5, 3, 4, 1].
        assert_eq!(keys, vec![2, 5, 3, 4, 1]);
    }
}
