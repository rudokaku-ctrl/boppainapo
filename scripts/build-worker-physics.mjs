import { mkdir, readFile, writeFile } from 'node:fs/promises';

const source = await readFile(new URL(import.meta.resolve('@dimforge/rapier3d-compat')), 'utf8');
// Workers need a compiled Wasm import rather than the browser bundle's inline bytes.
const inline = /module_or_path:[\w$]+\.toByteArray\("(AGFzbQ[A-Za-z0-9+/=]+)"\)\.buffer/;
const match = inline.exec(source);
if (!match) throw new Error('The Rapier Wasm initializer changed. Update the Worker build.');
const output = new URL('../.wrangler/rapier/', import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all([
  writeFile(new URL('rapier.wasm', output), Buffer.from(match[1], 'base64')),
  writeFile(new URL('rapier.mjs', output), 'import wasm from "./rapier.wasm";\n'
    + source.replace(inline, 'module_or_path:wasm').replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n')),
]);
