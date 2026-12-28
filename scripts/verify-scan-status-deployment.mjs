import { deploymentToken } from './deployment-token.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireScan, localProvider, localSource, observedScan, openSources, scanArguments } from './scan-deployment.mjs';

// 观察窗口只读。仅 --submit 且实例空闲时，使用独立登录会话提交普通扫描。
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { deployment, origin, submit } = scanArguments(root, process.argv.slice(2));
const output = join(root, 'deploy/.validation/scan-status');
const { chromium } = createRequire(join(root, 'web/package.json'))('@playwright/test');
const token = deploymentToken(deployment);
const sessions = [];
const result = { passed: false, observerSubmissions: 0, samples: [], reloadVerified: false, navigationVerified: false };
let browser, observer, latest, error;
let reading = Promise.resolve();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function save() {
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'result.json'), JSON.stringify(result, null, 2));
}
async function session() {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 960 } });
  const response = await context.request.get(`${origin}/api/v1/auth/status`, {
    headers: { Authorization: `Bearer ${token}`, Origin: origin }, maxRedirects: 0,
  });
  assert.equal(response.status(), 200, 'Verification login failed');
  const login = await response.json();
  assert.equal(login.authenticated, true);
  sessions.push(context);
  return context;
}
async function waitFor(check, label) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (error) throw error;
    if (await check()) return;
    await sleep(250);
  }
  throw new Error(label);
}
async function visibleProgress() {
  const content = await localSource(observer).locator('.local-scan-status').innerText();
  return Number(content.match(/正在扫描音乐，已发现\s+(\d+)\s+首曲目/)?.[1] ?? 0);
}
async function screenshot(name) {
  mkdirSync(output, { recursive: true });
  await localSource(observer).locator('.local-scan-status').screenshot({ path: join(output, name) });
}
async function directoryScreenshot(name) {
  const source = localSource(observer);
  await source.screenshot({ path: join(output, name), mask: [source.locator('.directory-saved-name')] });
}

mkdirSync(output, { recursive: true });
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const observerContext = await session();
  const provider = await localProvider(observerContext.request, origin);
  const instance = provider.id;
  observer = await observerContext.newPage();
  await observer.route('**/api/v1/provider-instances/*/scan-jobs', route => {
    result.observerSubmissions++;
    return route.abort();
  });
  await openSources(observer, origin);
  const source = localSource(observer);
  const configurationResponse = await observerContext.request.get(`${origin}/api/v1/admin/plugin-instances/${instance}/configuration`);
  assert.equal(configurationResponse.status(), 200, 'Directory configuration read failed');
  const configuration = await configurationResponse.json();
  const statisticsResponse = await observerContext.request.get(`${origin}/api/v1/provider-instances/${instance}/root-statistics`);
  assert.equal(statisticsResponse.status(), 200, 'Directory statistics read failed');
  const statistics = await statisticsResponse.json();
  result.directoryStatistics = [];
  for (const directory of configuration.roots) {
    const expected = statistics.roots.find((item) => item.rootId === directory.id) ?? { trackCount: 0, sizeBytes: 0 };
    const row = source.locator('.directory-saved-list li').filter({
      has: observer.getByText(directory.name, { exact: true }),
    });
    await waitFor(async () => new RegExp(`^${expected.trackCount} 首 · `).test(await row.locator('.directory-saved-stats').innerText()),
      'Directory track count did not match the published library');
    const text = await row.locator('.directory-saved-stats').innerText();
    assert.match(text, / · \d+(?:\.\d+)? (?:B|KiB|MiB|GiB|TiB)$/, 'Directory size is not displayed');
    result.directoryStatistics.push({ trackCount: expected.trackCount, sizeBytes: expected.sizeBytes, display: text });
  }
  await directoryScreenshot('directory-statistics.png');
  const target = acquireScan(observerContext.request, origin, provider, submit ? async () => (await session()).request : null);
  observer.on('response', (response) => {
    reading = reading.then(async () => {
      const job = await observedScan(response, origin, instance, (await target).jobId);
      if (!job) return;
      const sample = { status: job.status, observed: job.progress.observed, complete: job.complete };
      if (!latest || latest.status !== sample.status || latest.observed !== sample.observed) {
        result.samples.push(sample);
        console.log(`Observer automatically detected ${sample.status}: ${sample.observed} tracks`);
        save();
      }
      latest = sample;
    }).catch((caught) => { error ??= caught; });
  });
  result.reusedExistingScan = (await target).reused;
  await waitFor(async () => latest?.status === 'running' && latest.observed > 0 && await visibleProgress() > 0,
    'Observer did not automatically display running progress');
  result.firstObserved = latest.observed;
  await screenshot('automatic-discovery.png');
  await observer.reload();
  await waitFor(async () => await visibleProgress() >= result.firstObserved, 'Refresh did not recover running progress');
  result.reloadVerified = true;
  await screenshot('after-refresh.png');
  await observer.goto(`${origin}/#/library`);
  await source.waitFor({ state: 'detached' });
  await openSources(observer, origin);
  await waitFor(async () => await visibleProgress() >= result.firstObserved, 'Returning to settings lost running progress');
  result.navigationVerified = true;
  await waitFor(async () => latest?.status === 'running' && latest.observed > result.firstObserved
    && await visibleProgress() > result.firstObserved, 'Automatically discovered progress did not increase');
  result.increasedObserved = latest.observed;
  await screenshot('automatic-increase.png');
  await observer.setViewportSize({ width: 390, height: 844 });
  await directoryScreenshot('mobile-statistics.png');
  result.mobileNoOverflow = await source.locator('.directory-saved-list').evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
  assert.ok(result.mobileNoOverflow, 'Directory statistics overflow on a narrow viewport');
  assert.equal(result.observerSubmissions, 0, 'Observer unexpectedly submitted a scan');
  result.passed = true;
  console.log('Automatic discovery, refresh, navigation, and increasing progress verified');
} catch (caught) {
  // 只记录去除会话凭据后的错误首行，避免输出浏览器请求头。
  let message = String(caught?.message ?? caught).split('\n')[0].replaceAll(token, '[redacted]');
  result.failure = message;
  console.error(message);
  process.exitCode = 1;
} finally {
  await reading;
  result.logoutSucceeded = true;
  for (const context of sessions) {
    const response = await context.request.delete(`${origin}/api/v1/auth/status`, {
      headers: { Origin: origin }, timeout: 10_000, maxRedirects: 0,
    }).catch(() => null);
    result.logoutSucceeded &&= response?.ok() ?? false;
  }
  await browser?.close();
  if (!result.logoutSucceeded) { result.passed = false; process.exitCode = 1; }
  save();
}
