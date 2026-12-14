// Writes out/proofs/forge-shaders.jar: a Forge-shaped jar (META-INF/mods.toml,
// a compiled class, FML in the manifest) that also carries a small shaders/
// folder. The Convert screen must call it a Forge jar, not a shader pack, and
// still import its shaders. Run: node tools/make-forge-jar.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out/proofs');
await mkdir(OUT, { recursive: true });

const files = new Map([
  ['META-INF/mods.toml', 'modLoader="javafml"\nloaderVersion="[47,)"\n[[mods]]\nmodId="create"\nversion="6.0.8"\n'],
  ['META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\nFMLModType: MOD\nImplementation-Title: create\n'],
  ['com/simibubi/create/Create.class', new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52])],
  ['shaders/shaders.properties', 'profile=HIGH\n'],
  ['shaders/final.fsh', 'void main() { gl_FragColor = texture2D(gcolor, texCoord); }\n'],
  ['shaders/composite1.fsh', 'void main() { gl_FragColor = texture2D(gcolor, texCoord); }\n'],
]);
await writeFile(join(OUT, 'forge-shaders.jar'), zipStored(files));
console.log('wrote out/proofs/forge-shaders.jar (' + zipStored(files).length + ' bytes)');
