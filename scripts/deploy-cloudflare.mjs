import { spawnSync } from 'node:child_process';
import { readFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LAN_VERSION } from '../src/lan-state.js';

const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, GITHUB_STEP_SUMMARY: summary } = process.env;
if (!/^[a-f0-9]{32}$/i.test(account ?? '') || !token) {
  throw new Error('GitHub Actions に CLOUDFLARE_ACCOUNT_ID と CLOUDFLARE_API_TOKEN を登録してください。');
}
const apiOrigin = 'https://api.cloudflare.com/client/v4';
async function cf(path, values, allowMissing = false) {
  const url = `${apiOrigin}/accounts/${account}/${path}`;
  const response = await fetch(url, {
    method: values ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(values && { 'Content-Type': 'application/json' }) },
    body: values && JSON.stringify(values),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (allowMissing && (response.status === 404 || data.errors?.some(error => error.code === 8000007))) return null;
  if (!response.ok || !data.success) {
    const codes = data.errors?.map(error => error.code).join(', ');
    throw new Error(`Cloudflare ${path} failed (HTTP ${response.status}${codes ? `, code ${codes}` : ''}).`);
  }
  return data.result;
}

const buildEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
function run(entry, args, env = buildEnv, cwd) {
  const command = spawnSync(process.execPath, [entry, ...args], { stdio: 'inherit', env, cwd });
  if (command.error) throw command.error;
  if (command.status !== 0) throw new Error(`${entry} ${args[0] ?? ''} failed.`);
}

async function waitFor(label, check) {
  for (let i = 0; i < 15; i++) {
    try {
      if (await check()) return;
    } catch { /* The new deployment may still be propagating. */ }
    await delay(4000);
  }
  throw new Error(`${label} could not be verified.`);
}

const [{ subdomain }, { name: worker }, { name: pagesProject }] = await Promise.all([
  cf('workers/subdomain'),
  readFile('wrangler.jsonc', 'utf8').then(JSON.parse),
  readFile('pages/wrangler.jsonc', 'utf8').then(JSON.parse),
]);
if (!/^[a-z0-9-]+$/.test(subdomain ?? '')) {
  throw new Error('Cloudflare Workers & Pages で workers.dev サブドメインを設定してください。');
}
const pages = await cf(`pages/projects/${pagesProject}`, undefined, true)
  ?? await cf('pages/projects', { name: pagesProject, production_branch: 'main' });
if (pages.source || pages.production_branch !== 'main' || !/^[a-z0-9-]+\.pages\.dev$/.test(pages.subdomain ?? '')) {
  throw new Error('既存の Pages プロジェクトが Direct Upload / main の構成と一致しません。');
}
const webOrigin = `https://${pages.subdomain}`;
const onlineOrigin = `https://${worker}.${subdomain}.workers.dev`;
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
run(wrangler, ['deploy', '--var', `PAGES_ORIGIN:${webOrigin}`]);
await waitFor('Worker health and Pages origin', async () => {
  const health = await fetch(`${onlineOrigin}/v1/health`, { headers: { Origin: webOrigin }, signal: AbortSignal.timeout(8000) });
  return health.ok && health.headers.get('Access-Control-Allow-Origin') === webOrigin
    && (await health.json()).version === LAN_VERSION;
});
run('scripts/build.mjs', [], { ...buildEnv, BOP_ONLINE_ORIGIN: onlineOrigin });
run(wrangler, ['pages', 'deploy', '--project-name', pagesProject, '--branch', 'main'], buildEnv, 'pages');
const build = await readFile('dist/index.html', 'utf8');
const asset = build.match(/\.\/assets\/[a-f0-9]+\/game\/main\.js/)?.[0];
await waitFor('Pages game and current build', async () => {
  const page = await fetch(`${webOrigin}/?release=${process.env.GITHUB_SHA ?? Date.now()}`, { signal: AbortSignal.timeout(8000) });
  const html = await page.text();
  return page.ok && html.includes(`content="${onlineOrigin}"`) && asset && html.includes(asset)
    && (await fetch(new URL(asset, webOrigin), { signal: AbortSignal.timeout(8000) })).ok;
});
const {
  CLOUDFLARE_API_TOKEN: _apiToken,
  CLOUDFLARE_ACCOUNT_ID: _accountId,
  ...verifyEnv
} = buildEnv;
run('--test', ['--test-name-pattern=production smoke', 'scripts/online.integration.mjs'], {
  ...verifyEnv, BOP_TEST_WORKER: onlineOrigin, BOP_TEST_SITE_ORIGIN: webOrigin,
});
console.log(`Game: ${webOrigin}/\nOnline Worker: ${onlineOrigin}`);
if (summary) await appendFile(summary, `### Cloudflare production\n\n- [ゲームを遊ぶ](${webOrigin}/)\n- Worker: ${onlineOrigin}\n`);
