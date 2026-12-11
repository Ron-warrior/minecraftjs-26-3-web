// Copy-paste AI module maker. The game never calls an AI service and needs
// no API key. The flow is:
//
//   1. The player types an idea (and can paste extra text or code).
//   2. The game builds one ready prompt: the module rules from prompt.js,
//      the idea, and any pasted text.
//   3. The player copies that prompt and pastes it into the AI of their
//      choice (any chat AI in the browser).
//   4. The player pastes the AI reply back into the game.
//   5. The game cleans the reply, checks the manifest and the activate()
//      function, and hands clean code to installBytes().
//
// buildCopyPastePrompt({ idea, pasted }) -> the full prompt text to copy.
// parseAiReply(text, parseManifest?)    -> { code, manifest } or throws.
import { buildSystemPrompt } from './prompt.js';

// Title or idea -> a valid module id slug: lowercase, a-z0-9-, letter first.
export function suggestId(title) {
  let s = String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 48)
    .replace(/-+$/g, '');
  if (!s) s = 'my-mod';
  if (!/^[a-z]/.test(s)) s = 'mod-' + s;
  return s;
}

function defaultParseManifest(bytes) {
  const text = new TextDecoder().decode(bytes.subarray(0, 8192));
  const js = /^\/\/mcjs-module\s+(\{.*\})/.exec(text);
  const py = /^#\s*mcjs-module\s+(\{.*\})/.exec(text);
  const m = js || py;
  if (!m) throw new Error('Not a MinecraftJS module (no //mcjs-module manifest)');
  let j;
  try { j = JSON.parse(m[1]); } catch { throw new Error('Bad module manifest (invalid JSON)'); }
  if (!j.id || typeof j.id !== 'string') throw new Error('Bad module manifest (no id)');
  return {
    id: j.id,
    name: j.name || j.id,
    version: String(j.version || '1'),
    core: j.core || null,
    type: j.type || (py ? 'py' : 'js'),
    entry: j.entry || j.id,
    description: j.description || '',
  };
}

function isSlug(s) {
  return typeof s === 'string' && /^[a-z][a-z0-9-]*$/.test(s) && !s.endsWith('-') && !s.includes('--');
}

// Build the one prompt the player copies into their own AI.
// opts: { idea (aliases: prompt), pasted }
export function buildCopyPastePrompt(opts = {}) {
  const idea = String(opts.idea || opts.prompt || '').trim();
  if (!idea) throw new Error('Type your idea first, then press Copy Prompt.');
  const pasted = String(opts.pasted || '').trim();
  const parts = [
    buildSystemPrompt(),
    '',
    '## Build this module',
    '',
    idea,
  ];
  if (pasted) {
    parts.push(
      '',
      '## Extra text or code the user pasted for reference',
      '',
      'Use it, but the result must still be one module file:',
      '',
      pasted.slice(0, 12000),
    );
  }
  return parts.join('\n');
}

// Pull the module code out of an AI reply. Handles markdown code fences and
// chatty text before or after the code.
export function extractModuleCode(text) {
  const raw = String(text || '');
  const fence = /```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)```/g;
  let m;
  let best = null;
  while ((m = fence.exec(raw)) !== null) {
    const body = m[1];
    if (body.includes('//mcjs-module') && body.includes('function activate')) { best = body; break; }
    if (!best && (body.includes('//mcjs-module') || body.includes('# mcjs-module'))) best = body;
  }
  let code = best !== null ? best : raw;
  // Trim anything before the manifest line.
  const jsAt = code.indexOf('//mcjs-module');
  const pyAt = code.indexOf('# mcjs-module');
  const starts = [jsAt, pyAt].filter((n) => n >= 0);
  if (starts.length) {
    const start = Math.min(...starts);
    if (start > 0) code = code.slice(start);
  }
  code = code.replace(/```\s*$/, '').trim();
  if (code.endsWith('```')) code = code.slice(0, -3).trimEnd();
  return code;
}

function validateModule(code, parseManifest) {
  const isJs = code.startsWith('//mcjs-module');
  const isPy = code.startsWith('# mcjs-module') || code.startsWith('#mcjs-module');
  if (!isJs && !isPy) {
    throw new Error('The pasted reply does not start with a //mcjs-module manifest line. Paste the full AI reply, code block included.');
  }
  if (isJs && !code.includes('function activate')) {
    throw new Error('The pasted reply has no activate(api) function. Ask the AI again and paste the full reply.');
  }
  const manifest = parseManifest(new TextEncoder().encode(code));
  if (!isSlug(manifest.id)) throw new Error('The AI picked an invalid module id "' + manifest.id + '". Ids use lowercase letters, numbers and hyphens, starting with a letter.');
  if (manifest.entry && manifest.entry !== manifest.id && !String(manifest.entry).includes('.')) manifest.entry = manifest.id;
  return manifest;
}

// Clean and check an AI reply pasted back into the game.
// Returns { code, manifest }. Throws a clear Error on any failure.
export function parseAiReply(text, parseManifest) {
  const parse = typeof parseManifest === 'function' ? parseManifest : defaultParseManifest;
  if (!String(text || '').trim()) throw new Error('Paste the AI reply first, then press Install.');
  const code = extractModuleCode(text);
  const manifest = validateModule(code, parse);
  return { code, manifest };
}

export default { buildCopyPastePrompt, parseAiReply, extractModuleCode, suggestId };
