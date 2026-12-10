#!/usr/bin/env node
// Renders the markdown notes in docs/ to standalone HTML pages for GitHub
// Pages (source: main branch, /docs). The .md files stay the single source
// of truth; the .html files are generated. Do not edit the .html by hand.
//
//   npm run build:docs           regenerate docs/*.html from docs/*.md
//   npm run build:docs:check     exit 1 if any .html is out of date
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = join(root, "docs");
const checkOnly = process.argv.includes("--check");
const REPO = "https://github.com/Ron-warrior/minecraftjs-26-3-web";

// ---------------------------------------------------------------- escaping
const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => esc(s).replace(/"/g, "&quot;");

// ------------------------------------------------------------- inline md
// Code spans and links/autolinks are pulled out first so emphasis markers
// inside them are never touched; the rest is escaped, then emphasis applied.
function inline(text) {
  const stash = [];
  const put = (html) => {
    stash.push(html);
    return `\u0000${stash.length - 1}\u0000`;
  };
  let t = text.replace(/`([^`]+)`/g, (_, c) => put(`<code>${esc(c)}</code>`));
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) =>
    put(`<img src="${escAttr(src)}" alt="${escAttr(alt)}">`)
  );
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) =>
    put(`<a href="${escAttr(url)}">${esc(label)}</a>`)
  );
  t = t.replace(/<(https?:\/\/[^>\s]+)>/g, (_, url) =>
    put(`<a href="${escAttr(url)}">${esc(url)}</a>`)
  );
  t = esc(t);
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  t = t.replace(
    /(?<![A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])/g,
    "<em>$1</em>"
  );
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[Number(i)]);
}

const plainText = (s) =>
  s
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|[*_]/g, "")
    .trim();

function slugify(text, seen) {
  let slug = plainText(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
  if (!slug) slug = "section";
  const base = slug;
  let n = 2;
  while (seen.has(slug)) slug = `${base}-${n++}`;
  seen.add(slug);
  return slug;
}

// --------------------------------------------------------------- block md
const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
const isTableSep = (l) => /^\s*\|[\s:|-]+\|\s*$/.test(l) && l.includes("-");
const splitRow = (l) =>
  l
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
const isSpecial = (l) =>
  /^#{1,6}\s/.test(l) ||
  /^```/.test(l) ||
  isTableRow(l) ||
  /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l) ||
  /^\s*([-*+]|\d+\.)\s+/.test(l) ||
  /^\s*>/.test(l);

function renderTable(lines) {
  const rows = lines.filter((l) => !isTableSep(l)).map(splitRow);
  if (!rows.length) return "";
  const [head, ...body] = rows;
  const th = head.map((c) => `<th>${inline(c)}</th>`).join("");
  const trs = body
    .map(
      (r) =>
        `<tr>${head
          .map((_, i) => `<td>${inline(r[i] ?? "")}</td>`)
          .join("")}</tr>`
    )
    .join("\n");
  return `<div class="twrap"><table>\n<thead><tr>${th}</tr></thead>\n<tbody>\n${trs}\n</tbody></table></div>`;
}

// Collect a list block: items with their indent level; indented lines that
// are not items continue the previous item.
function renderList(lines) {
  const items = [];
  for (const l of lines) {
    const m = l.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (m) {
      items.push({
        level: Math.min(1, Math.floor(m[1].replace(/\t/g, "  ").length / 2)),
        ordered: /\d/.test(m[2]),
        text: m[3],
      });
    } else if (items.length) {
      items[items.length - 1].text += " " + l.trim();
    }
  }
  const renderLevel = (start, level) => {
    const tag = items[start]?.ordered ? "ol" : "ul";
    let html = `<${tag}>`;
    let i = start;
    while (i < items.length && items[i].level >= level) {
      let inner = inline(items[i].text);
      i++;
      if (i < items.length && items[i].level > level) {
        const [nested, next] = renderLevel(i, items[i].level);
        inner += nested;
        i = next;
      }
      html += `<li>${inner}</li>`;
    }
    return [html + `</${tag}>`, i];
  };
  return renderLevel(0, items[0].level)[0];
}

function renderMarkdown(src) {
  const lines = src.split(/\r?\n/);
  const seen = new Set();
  const toc = [];
  let title = null;
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    // fenced code
    if (/^```/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; // closing fence
      html += `<pre><code>${esc(buf.join("\n"))}</code></pre>\n`;
      continue;
    }
    // heading
    const h = line.match(/^(#{1,4})\s+(.*?)\s*#*\s*$/);
    if (h) {
      const level = h[1].length;
      const text = h[2];
      const id = slugify(text, seen);
      if (level === 1 && !title) title = plainText(text);
      if (level === 2 || level === 3)
        toc.push({ level, id, label: plainText(text) });
      html += `<h${level} id="${id}">${inline(text)}</h${level}>\n`;
      i++;
      continue;
    }
    // horizontal rule
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      html += "<hr>\n";
      i++;
      continue;
    }
    // table
    if (isTableRow(line)) {
      const buf = [];
      while (i < lines.length && isTableRow(lines[i])) buf.push(lines[i++]);
      html += renderTable(buf) + "\n";
      continue;
    }
    // list
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const buf = [];
      while (
        i < lines.length &&
        (/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) || /^\s+\S/.test(lines[i]))
      )
        buf.push(lines[i++]);
      html += renderList(buf) + "\n";
      continue;
    }
    // blockquote
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i]))
        buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      html += `<blockquote><p>${inline(buf.join(" "))}</p></blockquote>\n`;
      continue;
    }
    // paragraph
    const buf = [];
    while (i < lines.length && lines[i].trim() && !isSpecial(lines[i]))
      buf.push(lines[i++].trim());
    html += `<p>${inline(buf.join(" "))}</p>\n`;
  }
  return { title: title ?? "Untitled", toc, html };
}

// ------------------------------------------------------------------- page
const CSS = `
*{box-sizing:border-box}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:#0d1117;color:#e8eef5;line-height:1.65}
a{color:#7cc47f}
header.site{border-bottom:1px solid #263645;background:rgba(13,17,23,.92)}
.bar{max-width:860px;margin:0 auto;padding:14px 20px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}
.logo{width:26px;height:26px;border-radius:6px;background:linear-gradient(145deg,#7cb342 0 55%,#8d6e63 55%);flex:none}
.bar .brand{color:#e8eef5;text-decoration:none;font-weight:700}
.bar nav{margin-left:auto;display:flex;gap:16px}
.bar nav a{color:#9fb0c1;text-decoration:none;font-size:14px}
.bar nav a:hover{color:#e8eef5}
main{max-width:860px;margin:0 auto;padding:36px 20px 70px}
.crumb{color:#9fb0c1;font-size:14px;margin:0 0 22px}
.panel{background:#f7f9fb;color:#1c2733;border-radius:12px;padding:34px 38px;overflow-wrap:break-word}
.panel a{color:#116329}
.panel h1{font-size:32px;line-height:1.2;margin:0 0 18px}
.panel h2{font-size:23px;margin:36px 0 10px;padding-top:20px;border-top:1px solid #d8e2ea}
.panel h3{font-size:18px;margin:28px 0 8px}
.panel h4{font-size:16px;margin:22px 0 8px}
.panel p{margin:10px 0}
.panel ul,.panel ol{margin:10px 0;padding-left:26px}
.panel li{margin:5px 0}
.panel code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.87em;background:#e8eef3;color:#7a2d12;padding:.12em .4em;border-radius:5px}
.panel pre{background:#0d1520;border-radius:10px;padding:18px 20px;overflow-x:auto}
.panel pre code{background:none;color:#c9d8e6;padding:0;font-size:13.5px;line-height:1.6}
.panel blockquote{margin:14px 0;padding:4px 18px;border-left:4px solid #7cb342;background:#eef4ea;border-radius:0 8px 8px 0}
.panel hr{border:none;border-top:1px solid #d8e2ea;margin:26px 0}
.twrap{overflow-x:auto;margin:14px 0}
.panel table{border-collapse:collapse;font-size:14px;min-width:100%}
.panel th,.panel td{text-align:left;padding:8px 12px;border-bottom:1px solid #dde6ee;vertical-align:top}
.panel th{background:#eef3f7;font-size:12.5px;text-transform:uppercase;letter-spacing:.04em}
.panel td code{word-break:break-all}
.panel img{max-width:100%}
.toc{background:#101922;border:1px solid #263645;border-radius:12px;padding:20px 24px;margin-bottom:28px}
.toc h2{font-size:15px;margin:0 0 10px;color:#9fb0c1;text-transform:uppercase;letter-spacing:.06em}
.toc ol{margin:0;padding-left:22px}
.toc li{margin:4px 0;font-size:14.5px}
.toc .lv3{margin-left:18px;list-style:none}
.toc a{color:#c9daf0}
@media (max-width:640px){
  main{padding:24px 14px 50px}
  .panel{padding:22px 18px}
  .panel h1{font-size:25px}
  .panel h2{font-size:20px}
  .bar nav{gap:12px}
  .bar nav a{font-size:13px}
}
`;

function page({ mdName, title, toc, html }) {
  const tocHtml = toc.length
    ? `<div class="toc"><h2>On this page</h2><ol>${toc
        .map(
          (t) =>
            `<li${t.level === 3 ? ' class="lv3"' : ""}><a href="#${t.id}">${esc(t.label)}</a></li>`
        )
        .join("")}</ol></div>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — MinecraftJS 26.3</title>
<meta name="description" content="${escAttr(title)} — MinecraftJS 26.3 documentation.">
<style>${CSS}</style>
</head>
<body>
<header class="site"><div class="bar"><span class="logo" aria-hidden="true"></span><a class="brand" href="./">MinecraftJS 26.3</a><nav><a href="./">Home</a><a href="${escAttr(mdName)}">Markdown source</a><a href="${REPO}">GitHub</a></nav></div></header>
<main>
<p class="crumb">Source: <a href="${escAttr(mdName)}">${esc(mdName)}</a> · Generated by <code>npm run build:docs</code> — edit the markdown, not this page.</p>
${tocHtml}
<article class="panel">
${html}</article>
</main>
</body>
</html>
`;
}

// -------------------------------------------------------------------- run
const mdFiles = readdirSync(docsDir)
  .filter((f) => f.endsWith(".md"))
  .sort();
if (!mdFiles.length) {
  console.error("build-docs: no .md files in docs/");
  process.exit(1);
}
let stale = 0;
for (const mdName of mdFiles) {
  const src = readFileSync(join(docsDir, mdName), "utf8");
  const rendered = renderMarkdown(src);
  const out = page({ mdName, ...rendered });
  const outName = mdName.replace(/\.md$/, ".html");
  const outPath = join(docsDir, outName);
  let current = null;
  try {
    current = readFileSync(outPath, "utf8");
  } catch {}
  if (current === out) {
    console.log(`ok      docs/${outName}`);
    continue;
  }
  stale++;
  if (checkOnly) {
    console.log(`STALE   docs/${outName} (run: npm run build:docs)`);
  } else {
    writeFileSync(outPath, out);
    console.log(`wrote   docs/${outName}  <-  docs/${mdName}`);
  }
}
if (checkOnly && stale) {
  console.error(`build-docs: ${stale} page(s) out of date`);
  process.exit(1);
}
console.log(
  checkOnly
    ? "build-docs: all doc pages are in sync with the markdown"
    : "build-docs: done"
);
