import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { parseOnlineOrigin } from '../src/online-client.js';

const root = new URL('../', import.meta.url);
const resolve = name => new URL(name, root);
const gameFiles = (await readdir(resolve('src/'), { withFileTypes: true }))
  .filter(file => file.isFile() && /\.(js|css)$/.test(file.name))
  .map(file => file.name).sort();
const soundFiles = (await readdir(resolve('src/audio/'))).filter(name => name.endsWith('.wav')).sort();
const fingerprint = createHash('sha256');
for (const name of ['package-lock.json', ...soundFiles.map(file => 'src/audio/' + file), ...gameFiles.map(file => 'src/' + file)]) {
  fingerprint.update(name).update(await readFile(resolve(name)));
}
// All game modules share a versioned folder so cached releases cannot mix their imports.
const assetPath = 'assets/' + fingerprint.digest('hex').slice(0, 12);
const distAssets = 'dist/' + assetPath;
await Promise.all(['game/audio/', 'vendor/'].map(folder =>
  mkdir(resolve(distAssets + '/' + folder), { recursive: true })));

const files = [
  ...gameFiles.map(file => ['src/' + file, 'game/' + file]),
  ...soundFiles.map(file => ['src/audio/' + file, 'game/audio/' + file]),
  ['node_modules/three/build/three.module.js', 'vendor/three.module.js'],
  ['node_modules/three/build/three.core.js', 'vendor/three.core.js'],
  ['node_modules/three/LICENSE', 'vendor/three-LICENSE.txt'],
  ['node_modules/@dimforge/rapier3d-compat/LICENSE', 'vendor/rapier-LICENSE.txt'],
];
await Promise.all(files.map(([source, target]) => copyFile(resolve(source), resolve(distAssets + '/' + target))));
const rapier = await readFile(resolve('node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs'), 'utf8');
await writeFile(resolve(distAssets + '/vendor/rapier.mjs'), rapier.replace(/\n\/\/# sourceMappingURL=[^\n]*\n?$/, '\n'));

const html = await readFile(resolve('index.html'), 'utf8');
const imports = {
  three: './' + assetPath + '/vendor/three.module.js',
  '@dimforge/rapier3d-compat': './' + assetPath + '/vendor/rapier.mjs',
};
const onlineOrigin = parseOnlineOrigin(process.env.BOP_ONLINE_ORIGIN);
const entry = html.replace('name="bop-online-origin" content=""', `name="bop-online-origin" content="${onlineOrigin}"`)
  .replace('</head>', '  <script type="importmap">' + JSON.stringify({ imports }) + '</script>\n</head>')
  .replaceAll('"/src/', '"./' + assetPath + '/game/');
await Promise.all([
  writeFile(resolve('dist/index.html'), entry),
  writeFile(resolve('dist/_headers'), '/\n  Cache-Control: no-cache\n\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n'),
]);
console.log('Browser build ready in dist/');
