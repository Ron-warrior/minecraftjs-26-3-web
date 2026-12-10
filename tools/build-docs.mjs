import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';

// Docs page generator: renders each docs/*.md into a matching .html page
// under docs/ so GitHub Pages (legacy source main + /docs) serves them.
//
// Kept deliberately tiny and dependency-free: headings, paragraphs, lists,
// code blocks, inline code, bold/italic, links and tables are enough for
// the project notes. The tests check that the generated html stays in
// sync with the markdown (tests/test-263-all.sh).

const here = new URL('.', import.meta.url).pathname;
const docsDir = here;

function esc(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function inline(text) {
  let s = esc(text);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, '<em>$1</em>');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
  return s;
}

function isTableRow(line) {
  return /^\s*\|.*\|\s*$/.test(line);
}

function isTableSep(line) {
  return /^\s*\|[\s:|-]+\|\s*$/.test(line) && line.includes('-');
}

function mdToHtml(md) {
  const lines = md.split('\n');
  const out = [];
  let i = 0;
  let listBuf = [];
  let tableBuf = [];
  let inCode = false;
  let codeBuf = [];
  let paraBuf = [];

  const flushPara = () => {
    if (paraBuf.length) {
      out.push('<p>' + inline(paraBuf.join(' ')) + '</p>');
      paraBuf = [];
    }
  };
  const flushList = () => {
    if (listBuf.length) {
      out.push('<ul>\n' + listBuf.map((li) => '  <li>' + inline(li) + '</li>').join('\n') + '\n</ul>');
      listBuf = [];
    }
  };
  const flushTable = () => {
    if (tableBuf.length >= 2) {
      const parse = (row) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const head = parse(tableBuf[0]);
      const rows = tableBuf.slice(2).map(parse);
      out.push(
        '<table>\n<thead><tr>' +
          head.map((h) => '<th>' + inline(h) + '</th>').join('') +
          '</tr></thead>\n<tbody>' +
          rows.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('\n') +
          '</tbody>\n</table>',
      );
    }
    tableBuf = [];
  };
  const flushCode = () => {
    if (inCode) {
      out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
      codeBuf = [];
      inCode = false;
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      flushPara();
      flushList();
      if (inCode) flushCode();
      else {
        inCode = true;
        codeBuf = [];
      }
      i++;
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      i++;
      continue;
    }
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flushPara();
      flushList();
      tableBuf.push(line);
      i++;
      continue;
    }
    if (isTableSep(line)) {
      tableBuf.push(line);
      i++;
      continue;
    }
    if (isTableRow(line) && tableBuf.length) {
      tableBuf.push(line);
      i++;
      continue;
    }
    if (tableBuf.length) flushTable();

    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushPara();
      flushList();
      const level = heading[1].length;
      out.push('<h' + level + '>' + inline(heading[2].trim()) + '</h' + level + '>');
      i++;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara();
      flushList();
      out.push('<hr />');
      i++;
      continue;
    }
    const ulItem = trimmed.match(/^[-*+]\s+(.*)$/);
    if (ulItem) {
      flushPara();
      listBuf.push(ulItem[1]);
      i++;
      continue;
    }
    if (listBuf.length) flushList();
    if (trimmed === '') {
      flushPara();
      i++;
      continue;
    }
    paraBuf.push(trimmed);
    i++;
  }
  flushPara();
  flushList();
  flushTable();
  flushCode();
  return out.join('\n');
}

const PAGE_CSS = `
:root { color-scheme: light dark; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; margin: 0; background: #f7f6f2; color: #17202e; }
@media (prefers-color-scheme: dark) { body { background: #0b1220; color: #e7eef8; } }
main { max-width: 880px; margin: 0 auto; padding: 32px 20px 64px; }
h1 { font-size: 30px; margin: 18px 0 10px; }
h2 { font-size: 22px; margin-top: 30px; border-bottom: 1px solid #22304a; padding-bottom: 6px; }
h3 { font-size: 17px; margin-top: 22px; }
p, li { max-width: 72ch; }
code { background: rgba(22,184,212,.16); padding: 1px 6px; border-radius: 6px; font-size: .92em; word-break: break-word; }
pre { background: #0b1220; color: #b7f0d0; padding: 14px; border-radius: 10px; overflow-x: auto; }
pre code { background: transparent; padding: 0; }
a { color: #16b8d4; }
table { border-collapse: collapse; margin: 14px 0; display: block; overflow-x: auto; max-width: 100%; }
th, td { border: 1px solid #22304a; padding: 7px 10px; text-align: left; }
blockquote { border-left: 3px solid #16b8d4; margin: 12px 0; padding: 2px 14px; opacity: .85; }
.topbar { max-width: 880px; margin: 0 auto; padding: 18px 20px 0; font-size: 14px; }
.topbar a { text-decoration: none; }
`;

function page(title, bodyHtml) {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    '<title>' + esc(title) + ' · MinecraftJS 26.3</title>',
    '<style>' + PAGE_CSS + '</style>',
    '</head>',
    '<body>',
    '<div class="topbar"><a href="index.html">\u2190 All docs</a></div>',
    '<main>',
    bodyHtml,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function titleFromMd(md, fallback) {
  const m = md.match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : fallback;
}

function buildIndex() {
  const entries = [
    ['SPEC.html', 'Specification'],
    ['operator-notes.html', 'Operator notes'],
    ['CURRENT_TASK.html', 'Current task'],
    ['HANDOFF.html', 'Hand-off'],
    ['263-MIGRATION.html', '26.3 migration'],
  ];
  const items = entries
    .map(([file, label]) => '    <li><a href="' + file + '">' + esc(label) + '</a></li>')
    .join('\n');
  return page(
    'Docs',
    [
      '<h1>Project docs</h1>',
      '<p>The project notes, generated from the markdown in <code>docs/</code>.</p>',
      '<ul>',
      items,
      '</ul>',
    ].join('\n'),
  );
}

const SKIP = new Set(['index.html']);
const mdFiles = readdirSync(docsDir).filter((f) => f.endsWith('.md'));

for (const file of mdFiles) {
  const mdPath = join(docsDir, file);
  const md = readFileSync(mdPath, 'utf8');
  const title = titleFromMd(md, basename(file, '.md'));
  const html = page(title, mdToHtml(md));
  const outPath = join(docsDir, basename(file, '.md') + '.html');
  writeFileSync(outPath, html);
}

writeFileSync(join(docsDir, 'index.html'), buildIndex());
