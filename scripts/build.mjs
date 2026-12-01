import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const resolve = name => new URL(name, root);
await Promise.all(['dist/', 'dist/src/', 'dist/vendor/'].map(folder =>
  mkdir(resolve(folder), { recursive: true })));

const files = [
  ...['main.js', 'input.js', 'camera.js', 'physics.js', 'visuals.js', 'style.css'].map(file => ['src/' + file, 'dist/src/' + file]),
  ['node_modules/three/build/three.module.js', 'dist/vendor/three.module.js'],
  ['node_modules/three/build/three.core.js', 'dist/vendor/three.core.js'],
  ['node_modules/three/LICENSE', 'dist/vendor/three-LICENSE.txt'],
  ['node_modules/@dimforge/rapier3d-compat/LICENSE', 'dist/vendor/rapier-LICENSE.txt'],
];
await Promise.all(files.map(([source, target]) => copyFile(resolve(source), resolve(target))));
const rapier = await readFile(resolve('node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs'), 'utf8');
await writeFile(resolve('dist/vendor/rapier.mjs'), rapier.replace(/\n\/\/# sourceMappingURL=[^\n]*\n?$/, '\n'));

const html = await readFile(resolve('index.html'), 'utf8');
const imports = {
  three: './vendor/three.module.js',
  '@dimforge/rapier3d-compat': './vendor/rapier.mjs',
};
const entry = html.replace('</head>', '  <script type="importmap">' + JSON.stringify({ imports }) + '</script>\n</head>')
  .replaceAll('"/src/', '"./src/');
await writeFile(resolve('dist/index.html'), entry);
console.log('Browser build ready in dist/');
