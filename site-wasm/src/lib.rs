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

fn segments() -> Vec<String> {
    let clean = current_path();
    let clean = clean.trim_matches('/');
    if clean.is_empty() {
        return Vec::new();
    }
    clean.split('/').map(|s| s.to_string()).collect()
}

/// Push a new path without a page reload. Falls back to a hard navigation.
fn push_state(path: &str) {
    let nav = (|| -> Result<(), JsValue> {
        let window = web_sys::window().ok_or_else(|| JsValue::NULL)?;
        let history = window.history().map_err(|_| JsValue::NULL)?;
        history.push_state_with_url(&JsValue::NULL, "", Some(path))?;
        Ok(())
    })();
    if nav.is_err() {
        if let Some(window) = web_sys::window() {
            let _ = window.location().set_href(path);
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
                    if !href.starts_with('/') || href.starts_with("//") {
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
                <a class="brand" href="/" onclick={go("/".to_string())}>
                    <span class="brand-mark">{ "MC" }</span>
                    <span class="brand-text">
                        <span class="brand-name">{ "MinecraftJS 26.3" }</span>
                        <span class="brand-sub">{ "A Minecraft client that runs in your browser" }</span>
                    </span>
                </a>
                <nav class="head-actions">
                    <a class="icon-link" href="/play/" onclick={go("/play/".to_string())} aria-label="How to play">{ "\u{1f3ae}" }</a>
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
                        <a class="side-link" href="/" onclick={go("/".to_string())}>{ "Overview" }</a>
                        <a class="side-link" href="/play/" onclick={go("/play/".to_string())}>{ "How to play" }</a>
                        <a class="side-link" href="/graphics/" onclick={go("/graphics/".to_string())}>{ "Graphics" }</a>
                        <a class="side-link" href="/build/" onclick={go("/build/".to_string())}>{ "Build and tests" }</a>
                        <p class="side-label">{ "Project docs" }</p>
                        { for DOCS.iter().map(|d| {
                            let href = format!("/docs/{}/", d.slug);
                            html! {
                                <a class="side-link sub" href={href.clone()} onclick={go(href)}>{ d.title }</a>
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
                    <a class="cta" href="/play/">{ "How to play" }</a>
                    <a class="cta ghost" href="/graphics/">{ "See the graphics" }</a>
                </div>
            </section>
            <img class="banner-img" src="media/banner.jpg" alt="Blocky voxel landscape with grass hills, a river and snow-capped mountains" />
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
