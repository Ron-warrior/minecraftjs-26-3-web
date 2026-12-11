//! MinecraftJS 26.3 site in Rust + WebAssembly (Yew).
//!
//! Routes:
//!   /                game overview with the banner and quick start
//!   /play            how to play and the default controls
//!   /graphics        WebGPU first, WebGL 2 fallback, shader packs
//!   /build           build commands, test gates and known status
//!   /docs            the five project notes, one page each
//!
//! Navigation is client-side: links push history state, popstate re-renders.
//! The theme is set once by a script in index.html; this code only toggles it.
//! Doc pages render the real markdown in `docs/` at build time, so the site
//! can never drift from the notes.

use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use yew::prelude::*;

// ---------------------------------------------------------------------------
// Browser helpers.
// ---------------------------------------------------------------------------

fn ls_get(key: &str) -> Option<String> {
    let storage = web_sys::window()?.local_storage().ok()??;
    storage.get_item(key).ok().flatten()
}

fn ls_set(key: &str, value: &str) {
    if let Some(storage) = web_sys::window()
        .and_then(|w| w.local_storage().ok())
        .flatten()
    {
        let _ = storage.set_item(key, value);
    }
}

fn document_element() -> Option<web_sys::Element> {
    web_sys::window()?.document()?.document_element()
}

fn current_path() -> String {
    web_sys::window()
        .and_then(|w| w.location().pathname().ok())
        .unwrap_or_else(|| "/".into())
}

/// The app may run under a subpath (GitHub Pages serves /<repo>/).
/// Everything below that prefix is routing; the prefix is not.
fn base_path() -> String {
    // Set by the build as BASE_PATH; empty for root deploys.
    option_env!("BASE_PATH").unwrap_or("").to_string()
}

fn segments() -> Vec<String> {
    let clean = current_path();
    let base = base_path();
    let clean = clean.strip_prefix(&base).unwrap_or(&clean);
    let clean = clean.trim_matches('/');
    if clean.is_empty() {
        return Vec::new();
    }
    clean.split('/').map(|s| s.to_string()).collect()
}

/// Prefix a route path with the deploy base path, for hrefs and pushState.
/// Idempotent: a path that already carries the prefix is returned as is.
/// (Click handlers read full hrefs back from the DOM.)
fn bp(path: &str) -> String {
    let base = base_path();
    if !base.is_empty() && (path == base || path.starts_with(&format!("{}/", base))) {
        return path.to_string();
    }
    format!("{}{}", base, path)
}

/// Push a new path without a page reload. Falls back to a hard navigation.
fn push_state(path: &str) {
    let full = bp(path);
    let nav = (|| -> Result<(), JsValue> {
        let window = web_sys::window().ok_or_else(|| JsValue::NULL)?;
        let history = window.history().map_err(|_| JsValue::NULL)?;
        history.push_state_with_url(&JsValue::NULL, "", Some(&full))?;
        Ok(())
    })();
    if nav.is_err() {
        if let Some(window) = web_sys::window() {
            let _ = window.location().set_href(&full);
        }
    }
}

// ---------------------------------------------------------------------------
// App and routing.
// ---------------------------------------------------------------------------

#[function_component(App)]
fn app() -> Html {
    let route_state = use_state(segments);
    use_effect_with((), {
        let route_state = route_state.clone();
        move |_| {
            let window = web_sys::window().expect("window");
            let document = window.document().expect("document");

            // Back/forward: re-read the path.
            let on_pop_state = route_state.clone();
            let on_pop: Closure<dyn FnMut()> =
                Closure::wrap(Box::new(move || on_pop_state.set(segments())));
            let _ = window.add_event_listener_with_callback(
                "popstate",
                on_pop.as_ref().unchecked_ref(),
            );

            // In-page links (hero buttons, doc tiles, pager): navigate
            // without a reload. Sidebar links set their own handler first
            // and call prevent_default, so they are skipped here.
            let on_click_state = route_state.clone();
            let on_click: Closure<dyn FnMut(web_sys::Event)> =
                Closure::wrap(Box::new(move |event: web_sys::Event| {
                    if event.default_prevented() {
                        return;
                    }
                    let Some(target) = event.target() else { return };
                    let Ok(node) = target.dyn_into::<web_sys::Node>() else { return };
                    let mut current = node.parent_element();
                    let mut href: Option<String> = None;
                    while let Some(el) = current {
                        if el.tag_name() == "A" {
                            href = el.get_attribute("href");
                            break;
                        }
                        current = el.parent_element();
                    }
                    let Some(href) = href else { return };
                    if href.starts_with("//") || !(href.starts_with('/') || href.starts_with("./")) {
                        return;
                    }
                    event.prevent_default();
                    push_state(&href);
                    on_click_state.set(segments());
                }));
            let _ = document.add_event_listener_with_callback(
                "click",
                on_click.as_ref().unchecked_ref(),
            );

            move || {
                let _ = window.remove_event_listener_with_callback(
                    "popstate",
                    on_pop.as_ref().unchecked_ref(),
                );
                let _ = document.remove_event_listener_with_callback(
                    "click",
                    on_click.as_ref().unchecked_ref(),
                );
            }
        }
    });
    let route = (*route_state).clone();
    let (body, title) = route_page(&route);
    if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
        doc.set_title(title);
    }
    html! {
        <Layout route={route_state}>
            { body }
        </Layout>
    }
}


fn route_page(segs: &[String]) -> (Html, &'static str) {
    match segs.len() {
        0 => (html! { <Overview/> }, "MinecraftJS 26.3 — Play Minecraft in your browser"),
        1 if segs[0] == "play" => (html! { <Play/> }, "How to play · MinecraftJS 26.3"),
        1 if segs[0] == "graphics" => (html! { <Graphics/> }, "Graphics · MinecraftJS 26.3"),
        1 if segs[0] == "build" => (html! { <Build/> }, "Build and tests · MinecraftJS 26.3"),
        1 if segs[0] == "docs" => (html! { <DocsIndex/> }, "Docs · MinecraftJS 26.3"),
        2 if segs[0] == "docs" => match doc(&segs[1]) {
            Some(d) => (
                html! { <DocPage slug={segs[1].clone()}/> },
                d.title,
            ),
            None => (html! { <NotFound/> }, "Page not found · MinecraftJS 26.3"),
        },
        _ => (html! { <NotFound/> }, "Page not found · MinecraftJS 26.3"),
    }
}

// ---------------------------------------------------------------------------
// Layout: header, sidebar, footer. Theme toggle only; index.html owns it.
// ---------------------------------------------------------------------------

#[derive(Properties, PartialEq)]
struct LayoutProps {
    route: UseStateHandle<Vec<String>>,
    #[prop_or_default]
    children: Children,
}

#[function_component(Layout)]
fn layout(props: &LayoutProps) -> Html {
    let drawer = use_state(|| false);
    let theme = use_state(|| ls_get("mc-theme").unwrap_or_else(|| "dark".into()));

    let go = |target: String| {
        let route = props.route.clone();
        let drawer = drawer.clone();
        Callback::from(move |e: MouseEvent| {
            e.prevent_default();
            drawer.set(false);
            push_state(&target);
            route.set(segments());
        })
    };

    let theme_now = theme.clone();
    let toggle_theme = Callback::from(move |_| {
        let next = if *theme_now == "dark" { "light" } else { "dark" };
        ls_set("mc-theme", next);
        theme_now.set(next.to_string());
        if let Some(el) = document_element() {
            let _ = el.set_attribute("data-theme", next);
        }
    });

    let drawer_now = drawer.clone();
    let on_menu = Callback::from(move |_| drawer_now.set(!*drawer_now));
    let drawer_now2 = drawer.clone();
    let on_close = Callback::from(move |_| drawer_now2.set(false));

    let open = *drawer;
    html! {
        <>
            <a class="skip-link" href="#main">{ "Skip to content" }</a>
            <header class="site-head shell">
                <a class="brand" href={bp("/")} onclick={go("/".to_string())}>
                    <span class="brand-mark">{ "MC" }</span>
                    <span class="brand-text">
                        <span class="brand-name">{ "MinecraftJS 26.3" }</span>
                        <span class="brand-sub">{ "A Minecraft client that runs in your browser" }</span>
                    </span>
                </a>
                <nav class="head-actions">
                    <a class="icon-link" href={bp("/play/")} onclick={go("/play/".to_string())} aria-label="How to play">{ "\u{1f3ae}" }</a>
                    <button class="icon-btn" onclick={toggle_theme} aria-label="Toggle theme">{ if *theme == "dark" { "\u{2600}" } else { "\u{263e}" } }</button>
                </nav>
            </header>
            <div class="shell layout">
                <aside class={classes!("side", open.then_some("is-open"))}>
                    <div class="side-head">
                        <span>{ "Menu" }</span>
                        <button class="icon-btn side-close" onclick={on_close.clone()} aria-label="Close menu">{ "\u{2715}" }</button>
                    </div>
                    <nav class="side-nav">
                                                <a class="side-link" href={bp("/")} onclick={go("/".to_string())}>{"Overview"}</a>
                                                <a class="side-link" href={bp("/play/")} onclick={go("/play/".to_string())}>{"How to play"}</a>
                                                <a class="side-link" href={bp("/graphics/")} onclick={go("/graphics/".to_string())}>{"Graphics"}</a>
                                                <a class="side-link" href={bp("/build/")} onclick={go("/build/".to_string())}>{"Build and tests"}</a>
                        <p class="side-label">{ "Project docs" }</p>
                        { for DOCS.iter().map(|d| {
                            let raw = format!("/docs/{}/", d.slug);
                            html! {
                                <a class="side-link sub" href={bp(&raw)} onclick={go(raw)}>{ d.title }</a>
                            }
                        }) }
                    </nav>
                </aside>
                <main id="main" class="main">
                    { props.children.clone() }
                </main>
            </div>
            <footer class="site-foot shell">
                <span>{ "MinecraftJS 26.3" }</span>
                <span class="foot-sep">{ "·" }</span>
                <span>{ "Not affiliated with Mojang or Microsoft" }</span>
                <span class="foot-sep">{ "·" }</span>
                <a href="https://github.com/Ron-warrior/minecraftjs-26-3-web">{ "GitHub" }</a>
            </footer>
            <button class="menu-fab" onclick={on_menu} aria-label="Open menu">{ "\u{2630}" }</button>
            if open {
                <div class="scrim" onclick={on_close}></div>
            }
        </>
    }
}

// ---------------------------------------------------------------------------
// Overview.
// ---------------------------------------------------------------------------

#[function_component(Overview)]
fn overview() -> Html {
    html! {
        <>
            <p class="head-meta">
                <span>{ "MINECRAFT 26.3" }</span><span>{ "·" }</span>
                <span>{ "PROTOCOL 777" }</span><span>{ "·" }</span>
                <span>{ "WEBGPU FIRST" }</span>
            </p>
            <section class="hero">
                <p class="eyebrow">{ "A modern Minecraft client in your browser" }</p>
                <h2>{ "Minecraft 26.3, in a single tab." }</h2>
                <p class="lede">
                    { "Play full singleplayer with seeded world generation, survival and creative modes, mobs, redstone and containers. \
                       No install. No Mojang files are bundled: official assets download at first launch, check clean, then cache in your browser." }
                </p>
                <div class="hero-actions">
                                        <a class="cta" href={bp("/play/")}>{"How to play"}</a>
                                        <a class="cta ghost" href={bp("/graphics/")}>{"See the graphics"}</a>
                </div>
            </section>
            <img class="banner-img" src={bp("/media/banner.jpg")} alt="Blocky voxel landscape with grass hills, a river and snow-capped mountains" />
            <div class="card-grid">
                <article class="info-card">
                    <h3>{ "Play" }</h3>
                    <p>{ "Singleplayer world generation, survival and creative play, mobs, redstone, containers and browser persistence." }</p>
                </article>
                <article class="info-card">
                    <h3>{ "Graphics" }</h3>
                    <p>{ "WebGPU is the default renderer. If the GPU device is lost, the client saves WebGL 2 and reloads once, with no loop." }</p>
                </article>
                <article class="info-card">
                    <h3>{ "Share" }</h3>
                    <p>{ "Build one self-contained HTML file and send it to a friend. The first launch downloads and caches the official assets." }</p>
                </article>
                <article class="info-card">
                    <h3>{ "Modern only" }</h3>
                    <p>{ "Minecraft 26.3 and protocol 777 only. There is no legacy protocol switch and no version picker." }</p>
                </article>
            </div>
            <section class="panel">
                <h2>{ "Quick start" }</h2>
                <p>{ "Easiest path: build the single shareable file." }</p>
                <pre class="code-block">{ "npm install\nnpm run build:share" }</pre>
                <p>{ "Open " }<code>{ "dist/play.html" }</code>{ " in a modern browser, or send that one file to someone else." }</p>
                <p>{ "For development, run " }<code>{ "npm run dev" }</code>{ " and open " }<code>{ "http://127.0.0.1:3000" }</code>{ ". Use the dev server, not a plain static file server. The page needs its storage and fetch helpers." }</p>
            </section>
            <section class="panel">
                <h2>{ "Status at a glance" }</h2>
                <ul class="check-list">
                    <li><strong>{ "Works today: " }</strong>{ "singleplayer with an integrated local server, seeded world generation, survival and creative play, mobs, redstone, containers, and browser persistence." }</li>
                    <li><strong>{ "Graphics: " }</strong>{ "WebGPU rendering with automatic WebGL 2 fallback after device loss. WebGL 2 shader packs and the WebGPU Iris path live in Options." }</li>
                    <li><strong>{ "Not verified yet: " }</strong>{ "multiplayer exists in code for protocol 777, but it is not verified against a live 26.3 server. That test needs a real server and sign-in." }</li>
                </ul>
            </section>
        </>
    }
}

// ---------------------------------------------------------------------------
// Play.
// ---------------------------------------------------------------------------

#[function_component(Play)]
fn play() -> Html {
    html! {
        <>
            <p class="eyebrow">{ "How to play" }</p>
            <h1>{ "Start a world, then play." }</h1>
            <p class="lede">
                { "Open the game, pick singleplayer, and choose a world or make a new one with a seed. Worlds save in your browser. \
                   The first launch downloads the official 26.3 assets from Mojang, checks them, and caches them. Later launches are fast." }
            </p>
            <section class="panel">
                <h2>{ "First launch" }</h2>
                <ol class="steps">
                    <li><strong>{ "Open the game. " }</strong>{ "Use the dev server or the shared single file. A plain static server will not boot the development page." }</li>
                    <li><strong>{ "Wait for assets. " }</strong>{ "The client downloads the 26.3 jar and asset index from Mojang, checks the SHA-1, and unzips in memory. No Mojang bytes live in this repo." }</li>
                    <li><strong>{ "Start singleplayer. " }</strong>{ "Create a world with a seed, or open a saved one." }</li>
                    <li><strong>{ "Click to play. " }</strong>{ "The game captures your mouse. Press Escape to release it and open the pause menu." }</li>
                </ol>
            </section>
            <section class="panel">
                <h2>{ "Default controls" }</h2>
                <p>{ "These are the defaults from the game settings. You can change every key in Options, then Controls." }</p>
                <div class="table-wrap">
                    <table class="keys-table">
                        <thead><tr><th>{ "Action" }</th><th>{ "Key" }</th></tr></thead>
                        <tbody>
                            { for CONTROLS.iter().map(|(action, key)| html! {
                                <tr><td>{ *action }</td><td><code>{ *key }</code></td></tr>
                            }) }
                            <tr><td>{ "Mouse look" }</td><td><code>{ "Mouse" }</code></td></tr>
                            <tr><td>{ "Attack / break" }</td><td><code>{ "Left click" }</code></td></tr>
                            <tr><td>{ "Use / place" }</td><td><code>{ "Right click" }</code></td></tr>
                        </tbody>
                    </table>
                </div>
            </section>
            <section class="panel">
                <h2>{ "Survival and creative" }</h2>
                <p>{ "The integrated local server runs the whole singleplayer game: health and hunger in survival, flight and instant breaks in creative, mobs, furnaces, containers, redstone and commands. Type " }<code>{ "/" }</code>{ " to open the command line. Common commands include " }<code>{ "/time" }</code>{ ", " }<code>{ "/weather" }</code>{ ", " }<code>{ "/tp" }</code>{ ", " }<code>{ "/summon" }</code>{ " and " }<code>{ "/gamemode" }</code>{ "." }</p>
                <p>{ "Press " }<code>{ "F3" }</code>{ " for debug info and " }<code>{ "F11" }</code>{ " for fullscreen. Press " }<code>{ "F1" }</code>{ " to hide the interface." }</p>
            </section>
        </>
    }
}

static CONTROLS: &[(&str, &str)] = &[
    ("Forward", "W"),
    ("Left", "A"),
    ("Back", "S"),
    ("Right", "D"),
    ("Jump", "Space"),
    ("Sneak", "Left Shift"),
    ("Sprint", "Left Control"),
    ("Inventory", "E"),
    ("Drop item", "Q"),
    ("Chat", "T"),
    ("Command", "/"),
    ("Player list", "Tab"),
    ("Pick block", "Middle click"),
    ("Change perspective", "F5"),
    ("Zoom", "C"),
    ("Screenshot", "F2"),
    ("Hide interface", "F1"),
    ("Fullscreen", "F11"),
    ("Hotbar slots 1 to 9", "1 to 9"),
];

// ---------------------------------------------------------------------------
// Graphics.
// ---------------------------------------------------------------------------

#[function_component(Graphics)]
fn graphics() -> Html {
    html! {
        <>
            <p class="eyebrow">{ "Graphics" }</p>
            <h1>{ "WebGPU first. WebGL 2 if needed." }</h1>
            <p class="lede">
                { "The default renderer is WebGPU. If the WebGPU device is lost while you play, the client saves WebGL 2 as your graphics setting and reloads once. \
                   It does not loop. If WebGL 2 also fails, you get an error screen instead of a reload." }
            </p>
            <div class="card-grid">
                <article class="info-card">
                    <h3>{ "WebGPU is the default" }</h3>
                    <p>{ "New profiles start on WebGPU. A profile already saved on WebGL 2 stays on WebGL 2 until you change it in Options. There is no silent migration." }</p>
                </article>
                <article class="info-card">
                    <h3>{ "One safe fallback" }</h3>
                    <p>{ "A lost device during play triggers one reload on WebGL 2. The choice is saved before the reload, so the game boots straight onto the fallback." }</p>
                </article>
                <article class="info-card">
                    <h3>{ "No loop" }</h3>
                    <p>{ "If WebGL 2 has already failed, the client shows the boot error and does not reload. A loss at boot fails the boot task instead of looping." }</p>
                </article>
                <article class="info-card">
                    <h3>{ "Shader packs" }</h3>
                    <p>{ "WebGL 2 shader packs and the WebGPU Iris path live in Options. The Iris translator converts GLSL packs to WGSL, with a phase-1 post chain verified in the browser." }</p>
                </article>
            </div>
            <section class="panel">
                <h2>{ "What the fallback does, step by step" }</h2>
                <ol class="steps">
                    <li><strong>{ "Device lost. " }</strong>{ "The WebGPU device reports a loss. The client marks the fallback as active, once." }</li>
                    <li><strong>{ "Save WebGL 2. " }</strong>{ "The graphics setting is written to storage at once, before any reload." }</li>
                    <li><strong>{ "Reload once. " }</strong>{ "The page reloads and boots on WebGL 2. The usual leave-page prompt is skipped for this reload." }</li>
                    <li><strong>{ "Stop there. " }</strong>{ "If WebGL 2 also fails, the boot error shows. No second reload happens." }</li>
                </ol>
                <p>{ "Change the backend any time in Options. Picking WebGPU again clears the saved fallback." }</p>
            </section>
            <section class="panel">
                <h2>{ "Known limits" }</h2>
                <ul class="check-list">
                    <li>{ "Some WebGPU shader-pack stages are skipped: geometry and shadow passes, waving plants, and water reflection capture." }</li>
                    <li>{ "A true live-play WebGPU loss test needs a real GPU machine. The reload path is covered by an automated check in Chromium." }</li>
                </ul>
            </section>
        </>
    }
}

// ---------------------------------------------------------------------------
// Build.
// ---------------------------------------------------------------------------

#[function_component(Build)]
fn build() -> Html {
    html! {
        <>
            <p class="eyebrow">{ "Build and tests" }</p>
            <h1>{ "Build the game. Run the gates." }</h1>
            <p class="lede">{ "Three commands cover almost everything: dev, share and test. The test command runs the full 26.3 gate suite in Node." }</p>
            <section class="panel">
                <h2>{ "Commands" }</h2>
                <pre class="code-block">{ "# develop\nnpm install\nnpm run dev\n\n# one shareable file\nnpm run build:share\n\n# full 26.3 checks\nnpm test" }</pre>
                <p>{ "The dev server is " }<code>{ "tools/dev-server.mjs" }</code>{ ". It adds the storage and fetch helpers the page needs. Open " }<code>{ "http://127.0.0.1:3000" }</code>{ "." }</p>
                <p>{ "The share build writes " }<code>{ "dist/play.html" }</code>{ ". Open that one file, or send it to someone else." }</p>
            </section>
            <section class="panel">
                <h2>{ "What the gates check" }</h2>
                <p>{ "The suite compares world generation, rendering, shapes, packets and registry data against real 26.3 captures. A green gate means the numbers match 26.3." }</p>
                <div class="card-grid">
                    { for GATES.iter().map(|(title, text)| html! {
                        <article class="info-card"><h3>{ *title }</h3><p>{ *text }</p></article>
                    }) }
                </div>
            </section>
            <section class="panel">
                <h2>{ "Current status" }</h2>
                <ul class="check-list">
                    <li><strong>{ "Works today: " }</strong>{ "singleplayer, seeded worldgen, survival and creative, mobs, redstone, containers, persistence, WebGPU with WebGL 2 fallback." }</li>
                    <li><strong>{ "26.3 data: " }</strong>{ "35,723 block states and 1,286 blocks, checked against a real Java 26.3 oracle with zero mismatches on the recorded captures." }</li>
                    <li><strong>{ "Not verified yet: " }</strong>{ "multiplayer on protocol 777 against a live server. That check needs a real server and sign-in." }</li>
                    <li><strong>{ "This site: " }</strong>{ "built in Rust and WebAssembly. Its build writes the static files in " }<code>{ "site-wasm/dist" }</code>{ "." }</li>
                </ul>
            </section>
            <section class="panel">
                <h2>{ "Repository map" }</h2>
                <div class="table-wrap">
                    <table class="keys-table">
                        <thead><tr><th>{ "Path" }</th><th>{ "Purpose" }</th></tr></thead>
                        <tbody>
                            { for REPO_MAP.iter().map(|(path, purpose)| html! {
                                <tr><td><code>{ *path }</code></td><td>{ *purpose }</td></tr>
                            }) }
                        </tbody>
                    </table>
                </div>
            </section>
        </>
    }
}

static GATES: &[(&str, &str)] = &[
    ("States and blocks", "Every 26.3 block state, default and property against the state table."),
    ("Registries and items", "Blocks, items, entities and item defaults from the 26.3 data."),
    ("Shapes", "Collision and selection shapes for every block state."),
    ("World and chunks", "Seeded world generation and chunk decode against Java captures."),
    ("Render and mesher", "Blockstates, models, textures and mesh output on the 26.3 assets."),
    ("Packets", "Protocol 777 codecs, varints, NBT and chunk parsing self-tests."),
];

static REPO_MAP: &[(&str, &str)] = &[
    ("app/", "The game: entry page, boot flow, engine, data tables and the Rust/WASM core."),
    ("app/js/", "Engine modules: world, render, gfx, net, GUI, game, local server, audio and platform."),
    ("app/data/", "26.3 data tables plus the 1.8.9 base tables the engine still uses."),
    ("app/mcrs/", "Rust/WASM core, its JavaScript loader and the built WASM file."),
    ("tools/", "Build and development scripts, including the share build and the dev server."),
    ("tests/", "Node checks, browser smoke tests, benchmarks and checked-in fixtures."),
    ("docs/", "Project notes: spec, operator notes, task log, hand-off and migration history."),
    ("site-wasm/", "This website. Rust and WebAssembly, built with Trunk."),
];

// ---------------------------------------------------------------------------
// Docs: the real markdown files from `docs/`, rendered at build time.
// ---------------------------------------------------------------------------

struct Doc {
    slug: &'static str,
    title: &'static str,
    blurb: &'static str,
    md: &'static str,
}

static DOCS: &[Doc] = &[
    Doc {
        slug: "spec",
        title: "Specification",
        blurb: "The contract: 26.3 world data, the fixed render pipeline, and the asset rule.",
        md: include_str!("../../docs/SPEC.md"),
    },
    Doc {
        slug: "operator-notes",
        title: "Operator notes",
        blurb: "How to run and check the client, plus the working rules that keep it honest.",
        md: include_str!("../../docs/operator-notes.md"),
    },
    Doc {
        slug: "current-task",
        title: "Current task",
        blurb: "The latest task log: Iris shader packs on the WebGPU backend.",
        md: include_str!("../../docs/CURRENT_TASK.md"),
    },
    Doc {
        slug: "handoff",
        title: "Hand-off",
        blurb: "How to resume the shader work after a storage clear, and what not to regress.",
        md: include_str!("../../docs/HANDOFF.md"),
    },
    Doc {
        slug: "263-migration",
        title: "26.3 migration",
        blurb: "What changed in 26.3, what the oracle proved, and the order of the work queue.",
        md: include_str!("../../docs/263-MIGRATION.md"),
    },
    Doc {
        slug: "modules",
        title: "Modules",
        blurb: "How the game parts load, how to manage them, and how to make your own module.",
        md: include_str!("../../docs/MODULES.md"),
    },
];

fn doc(slug: &str) -> Option<&'static Doc> {
    DOCS.iter().find(|d| d.slug == slug)
}

fn md_to_html(md: &str) -> String {
    let mut html = String::new();
    let options = pulldown_cmark::Options::ENABLE_TABLES
        | pulldown_cmark::Options::ENABLE_STRIKETHROUGH;
    pulldown_cmark::html::push_html(
        &mut html,
        pulldown_cmark::Parser::new_ext(md, options),
    );
    html
}

#[function_component(DocsIndex)]
fn docs_index() -> Html {
    html! {
        <>
            <p class="eyebrow">{ "Project docs" }</p>
            <h1>{ "Docs" }</h1>
            <p class="lede">{ "The project notes, rendered from the markdown in " }<code>{ "docs/" }</code>{ ". Start with the spec, then operator notes." }</p>
            <div class="note-grid">
                { for DOCS.iter().map(|d| html! {
                    <a class="note-tile" href={bp(&format!("/docs/{}/", d.slug))}>
                        <span class="note-tile-title">{ d.title }</span>
                        <span class="note-tile-meta">{ d.blurb }</span>
                    </a>
                }) }
            </div>
        </>
    }
}

#[derive(Properties, PartialEq)]
struct DocProps {
    slug: String,
}

#[function_component(DocPage)]
fn doc_page(props: &DocProps) -> Html {
    let d = doc(&props.slug).unwrap();
    let idx = DOCS.iter().position(|x| x.slug == props.slug).unwrap_or(0);
    let prev = if idx > 0 { Some(&DOCS[idx - 1]) } else { None };
    let next = if idx + 1 < DOCS.len() { Some(&DOCS[idx + 1]) } else { None };
    let html_body = md_to_html(d.md);
    html! {
        <>
            <p class="note-kicker">{ d.title.to_uppercase() }</p>
            <article class="note-page md">
                <div class="md-body">{ Html::from_html_unchecked(AttrValue::from(html_body)) }</div>
            </article>
            <nav class="note-pager">
                if let Some(p) = prev {
                    <a href={bp(&format!("/docs/{}/", p.slug))}>{ format!("\u{2190} {}", p.title) }</a>
                }
                                <a href={bp("/docs/")}>{"All docs"}</a>
                if let Some(n) = next {
                    <a href={bp(&format!("/docs/{}/", n.slug))}>{ format!("{} \u{2192}", n.title) }</a>
                }
            </nav>
        </>
    }
}

#[function_component(NotFound)]
fn not_found() -> Html {
    html! {
        <>
            <h1>{ "Page not found" }</h1>
            <p class="lede">{ "That page does not exist. Go home or open the docs." }</p>
                        <p><a class="cta" href={bp("/")}>{"Home"}</a></p>
        </>
    }
}

#[wasm_bindgen(start)]
pub fn main() {
    yew::Renderer::<App>::new().render();
}
