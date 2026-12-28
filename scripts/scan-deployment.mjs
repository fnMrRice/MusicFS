import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

export class VerificationError extends Error {}
export function check(condition, message) {
  if (!condition) throw new VerificationError(message);
}

export function scanArguments(root, args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: { submit: { type: 'boolean', default: false } },
  });
  check(positionals.length <= 2, 'Usage: node <script> [deployment] [origin] [--submit]');
  const deployment = positionals[0] ? resolve(positionals[0]) : resolve(root, 'deploy/musicfs-windows-amd64');
  const url = new URL(positionals[1] ?? 'http://127.0.0.1:8080');
  check(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    && url.pathname === '/' && !url.search && !url.hash, 'Expected an HTTP(S) origin');
  return { deployment, origin: url.origin, submit: values.submit };
}

export function localSource(page) {
  return page.getByRole('region', { name: '本地音乐', exact: true });
}

export async function openSources(page, origin) {
  await page.goto(`${origin}/#/settings`);
  await page.getByRole('navigation', { name: '设置分类', exact: true })
    .getByRole('button', { name: '音乐源', exact: true }).click();
  await localSource(page).getByRole('button', { name: '添加本地目录', exact: true }).waitFor();
}

export async function localProvider(request, origin) {
  const response = await request.get(`${origin}/api/v1/provider-instances`, { maxRedirects: 0 });
  check(response.status() === 200, 'Could not read provider instances');
  const { items } = await response.json();
  const matches = items.filter(item => item.plugin?.id === 'musicfs.plugin.source.localfiles');
  check(matches.length === 1, 'Expected one local music provider');
  const [provider] = matches;
  check(typeof provider.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(provider.id)
    && ['available', 'online'].includes(provider.availability)
    && provider.capabilities?.includes('library.scan'), 'Local music scanning is unavailable');
  return provider;
}

const active = ['queued', 'running', 'retry_wait'];
const statuses = [...active, 'succeeded', 'failed', 'cancelled', 'paused'];
function validateJob(job, instance) {
  check(job?.providerInstanceId === instance && typeof job.jobId === 'string' && job.jobId
    && statuses.includes(job.status) && Number.isInteger(job.progress?.observed)
    && job.progress.observed >= 0 && typeof job.complete === 'boolean', 'Invalid scan status');
}

// 先复用正在进行的扫描。仅显式传入提交端时，才允许在空闲实例上创建一次普通扫描。
export async function acquireScan(request, origin, provider, submitter) {
  const base = `${origin}/api/v1/provider-instances/${provider.id}`;
  const status = await request.get(`${base}/scan-status`, { maxRedirects: 0 });
  check(status.status() === 200, 'Initial scan discovery failed');
  const { job } = await status.json();
  if (job !== null) {
    validateJob(job, provider.id);
    if (active.includes(job.status)) return { jobId: job.jobId, reused: true };
  }
  check(submitter, 'No active scan. Use --submit to start a full scan of configured local roots.');
  const schemaRevision = provider.configuration?.schemaRevision;
  const rootIds = provider.roots?.map(root => root.id);
  check(typeof schemaRevision === 'string' && schemaRevision && rootIds?.length > 0 && rootIds.length <= 256
    && rootIds.every(id => typeof id === 'string' && id) && new Set(rootIds).size === rootIds.length,
    'Invalid local music scan configuration');
  const actor = await submitter();
  const response = await actor.post(`${base}/scan-jobs`, {
    headers: { Origin: origin, 'Idempotency-Key': randomUUID() }, maxRedirects: 0,
    data: { mode: 'full', schemaRevision, rootIds, options: {} },
  });
  check(response.status() === 202, `Scan submission returned HTTP ${response.status()}`);
  const { jobId, merged } = await response.json();
  check(typeof jobId === 'string' && jobId && typeof merged === 'boolean', 'Invalid scan submission');
  return { jobId, reused: false, merged };
}

// 其他窗口发起的扫描通过 scan-status 被发现，已有任务也可能通过单个作业接口更新。
export async function observedScan(response, origin, instance, jobId) {
  if (response.request().method() !== 'GET') return null;
  const url = new URL(response.url());
  if (url.origin !== origin) return null;
  const status = url.pathname === `/api/v1/provider-instances/${instance}/scan-status`;
  if (!status && url.pathname !== `/api/v1/scan-jobs/${encodeURIComponent(jobId)}`) return null;
  check(response.status() === 200, `Scan status returned HTTP ${response.status()}`);
  const value = await response.json();
  const job = status ? value.job : value;
  if (status && job === null) return null;
  validateJob(job, instance);
  if (status && job.jobId !== jobId) return null;
  check(job.jobId === jobId, 'Unexpected scan job');
  return job;
}
