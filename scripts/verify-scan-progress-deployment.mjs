import { deploymentToken } from './deployment-token.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireScan, check, localProvider, localSource, observedScan, openSources, scanArguments, VerificationError } from './scan-deployment.mjs';

// 默认跟踪已有扫描。使用 --submit 时允许在空闲实例上提交一次完整扫描。
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { deployment, origin, submit } = scanArguments(root, process.argv.slice(2));
const output = join(root, 'deploy/.validation/scan-progress');
const { chromium } = createRequire(join(root, 'web/package.json'))('@playwright/test');
const started = Date.now();
const deadline = started + 15 * 60_000;
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const result = { passed: false, startedAt: new Date(started).toISOString(),
  submissions: 0, observerSubmissions: 0, polls: 0, failedRequests: 0, firstRunningCount: null,
  increasedRunningCount: null, samples: [], screenshots: [], logoutSucceeded: false };
let browser, context, page, session, latest, observerError;
let responses = Promise.resolve();

function timeout() {
  check(Date.now() < deadline, 'Scan verification exceeded the 15-minute deadline');
  return Math.min(30_000, deadline - Date.now());
}
function save() {
  result.elapsedMs = Date.now() - started;
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'result.json'), JSON.stringify(result, null, 2));
}
function observe(value) {
  result.polls++;
  const observed = value.progress.observed;
  const sample = { elapsedMs: Date.now() - started, status: value.status, observed,
    complete: value.complete === true,
    attemptCount: Number.isInteger(value.attemptCount) ? value.attemptCount : null,
    errorCode: /^[A-Z][A-Z0-9_]{0,63}$/.test(value.error?.code ?? '') ? value.error.code : null };
  const previous = latest;
  latest = sample;
  if (!previous || previous.status !== sample.status || previous.observed !== observed
    || previous.attemptCount !== sample.attemptCount || previous.errorCode !== sample.errorCode) {
    result.samples.push(sample);
    console.log(`Scan ${sample.status}: ${observed} tracks found`);
    save();
  }
}

async function screenshot(name) {
  // 只截取进度区域，避免把目录名称、路径或账号资料写入验收附件。
  await localSource(page).locator('.local-scan-status').screenshot({
    path: join(output, name), timeout: timeout(),
  });
  result.screenshots.push(name);
  save();
}

mkdirSync(output, { recursive: true });
try {
  const token = deploymentToken(deployment);
  check(token.length > 0, 'The deployment administrator token file is empty');
  browser = await chromium.launch({ channel: 'msedge', headless: true, timeout: timeout() });
  context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 960 } });
  context.setDefaultTimeout(30_000);
  page = await context.newPage();
  const ready = await context.request.get(`${origin}/api/v1/health/ready`, { timeout: timeout() });
  check(ready.ok(), 'The deployment is not ready; start it before verification');
  const login = await context.request.get(`${origin}/api/v1/auth/status`, {
    headers: { Authorization: `Bearer ${token}`, Origin: origin }, timeout: timeout(), maxRedirects: 0,
  });
  check(login.status() === 200, 'Verification login failed');
  session = await login.json();
  check(session.authenticated === true, 'Verification login returned an invalid session');
  const provider = await localProvider(context.request, origin);
  await page.route('**/api/v1/provider-instances/*/scan-jobs', route => {
    result.observerSubmissions++;
    return route.abort();
  });
  page.on('requestfailed', (request) => {
    if (/\/(?:scan-status|scan-jobs\/[^/]+)$/.test(new URL(request.url()).pathname)) result.failedRequests++;
  });
  await openSources(page, origin);
  const source = localSource(page);
  const target = acquireScan(context.request, origin, provider, submit ? () => context.request : null);
  page.on('response', (response) => {
    responses = responses.then(async () => {
      const job = await observedScan(response, origin, provider.id, (await target).jobId);
      if (job) observe(job);
    }).catch((error) => { observerError ??= error; });
  });
  const acquired = await target;
  result.reusedExistingScan = acquired.reused;
  result.submissions = acquired.reused ? 0 : 1;
  result.merged = acquired.merged;
  save();
  while (true) {
    timeout();
    if (observerError) throw observerError;
    check(result.observerSubmissions === 0, 'The observer attempted to submit a scan');
    const sample = latest;
    if (sample?.status === 'running' && sample.observed > 0) {
      // 页面显示也必须出现正数，避免仅验证服务端而遗漏前端更新链路。
      const statusText = await source.locator('.local-scan-status').innerText({ timeout: timeout() });
      const visibleCount = Number(statusText.match(/正在扫描音乐，已发现\s+(\d+)\s+首曲目/)?.[1] ?? 0);
      if (visibleCount > 0 && result.firstRunningCount === null) {
        result.firstRunningCount = sample.observed;
        await screenshot('running-first.png');
      } else if (visibleCount > result.firstRunningCount && result.firstRunningCount !== null
        && sample.observed > result.firstRunningCount && result.increasedRunningCount === null) {
        result.increasedRunningCount = sample.observed;
        await screenshot('running-increased.png');
      }
    }
    if (sample && ['succeeded', 'failed', 'cancelled', 'paused'].includes(sample.status)) {
      check(sample.status === 'succeeded' && sample.complete, 'The scan ended without complete success');
      check(result.firstRunningCount !== null, 'No positive running progress was observed');
      check(result.increasedRunningCount !== null, 'Running progress did not increase a second time');
      await source.getByText(`扫描完成，共发现 ${sample.observed} 首曲目。`, { exact: true }).waitFor({ timeout: timeout() });
      await screenshot('succeeded.png');
      result.passed = true;
      break;
    }
    await delay(Math.min(250, deadline - Date.now()));
  }
} catch (error) {
  // 不打印浏览器原始异常、响应正文或请求头，以免意外输出令牌。
  result.failure = error instanceof VerificationError ? error.message : 'Verification failed during browser or deployment access';
  console.error(result.failure);
  if (page && session && await localSource(page).locator('.local-scan-status').isVisible().catch(() => false)) {
    await screenshot('failed.png').catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await responses;
  if (session && context) {
    const logout = await context.request.delete(`${origin}/api/v1/auth/status`, {
      headers: { Origin: origin }, timeout: 10_000, maxRedirects: 0,
    }).catch(() => null);
    result.logoutSucceeded = logout?.ok() ?? false;
    if (!result.logoutSucceeded) {
      result.passed = false;
      result.failure ??= 'Verification session logout failed';
      console.error('Verification session logout failed');
      process.exitCode = 1;
    }
  }
  await browser?.close().catch(() => {
    result.passed = false;
    result.failure ??= 'Verification browser cleanup failed';
    console.error('Verification browser cleanup failed');
    process.exitCode = 1;
  });
  save();
  if (result.passed) console.log('Scan progress verification passed');
}
