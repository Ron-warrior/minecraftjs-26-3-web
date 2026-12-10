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
            <p class="lede">{ "The five project notes, rendered from the markdown in " }<code>{ "docs/" }</code>{ ". Start with the spec, then operator notes." }</p>
            <div class="note-grid">
                { for DOCS.iter().map(|d| html! {
                    <a class="note-tile" href={format!("/docs/{}/", d.slug)}>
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
                    <a href={format!("/docs/{}/", p.slug)}>{ format!("\u{2190} {}", p.title) }</a>
                }
                <a href="/docs/">{ "All docs" }</a>
                if let Some(n) = next {
                    <a href={format!("/docs/{}/", n.slug)}>{ format!("{} \u{2192}", n.title) }</a>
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
            <p><a class="cta" href="/">{ "Home" }</a></p>
        </>
    }
}

#[wasm_bindgen(start)]
pub fn main() {
    yew::Renderer::<App>::new().render();
} 