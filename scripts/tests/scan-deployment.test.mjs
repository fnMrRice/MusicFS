import assert from 'node:assert/strict';
import test from 'node:test';
import { acquireScan, localProvider, observedScan, openSources, scanArguments } from '../scan-deployment.mjs';

const origin = 'http://127.0.0.1:8080';
const provider = {
  id: 'local', plugin: { id: 'musicfs.plugin.source.localfiles' },
  availability: 'available', capabilities: ['library.scan'],
  configuration: { schemaRevision: 'r1' }, roots: [{ id: 'one' }, { id: 'two' }],
};
const statusPath = '/api/v1/provider-instances/local/scan-status';
const job = { providerInstanceId: provider.id, jobId: 'job-1', status: 'running', progress: { observed: 2 }, complete: false };
const response = (body, path = statusPath, code = 200) => ({
  request: () => ({ method: () => 'GET' }), url: () => new URL(path, origin).href,
  status: () => code, json: async () => body,
});
const initial = value => ({ get: async url => {
  assert.equal(url, origin + statusPath);
  return response({ job: value });
} });

test('starting a scan requires an explicit flag and an unambiguous origin', () => {
  assert.equal(scanArguments('.', []).submit, false);
  assert.equal(scanArguments('.', ['build', origin, '--submit']).submit, true);
  assert.throws(() => scanArguments('.', ['build', origin + '/another-service', '--submit']));
  assert.throws(() => scanArguments('.', ['--submit=false']));
  assert.throws(() => scanArguments('.', ['build', origin, 'extra']));
});

test('selects the local provider even when other scannable providers appear first', async () => {
  const other = { ...provider, id: 'cd', plugin: { id: 'musicfs.plugin.content.cd_album' } };
  const lookup = items => localProvider({ get: async () => response({ items }) }, origin);
  assert.equal(await lookup([other, provider]), provider);
  await assert.rejects(lookup([other]), /one local/);
  await assert.rejects(lookup([provider, provider]), /one local/);
  await assert.rejects(lookup([{ ...provider, availability: 'offline' }]), /unavailable/);
  await assert.rejects(lookup([{ ...provider, capabilities: [] }]), /unavailable/);
});

test('observation never creates an idle job or duplicates a pending job', async () => {
  await assert.rejects(acquireScan(initial(null), origin, provider), /--submit/);
  await assert.rejects(acquireScan(initial({ ...job, status: 'succeeded', complete: true }), origin, provider), /--submit/);
  for (const status of ['queued', 'running', 'retry_wait']) {
    const result = await acquireScan(initial({ ...job, status }), origin, provider, () => assert.fail('Unexpected submission'));
    assert.deepEqual(result, { jobId: 'job-1', reused: true });
  }
});

test('a single request scans every configured root without requesting metadata refresh', async () => {
  const posts = [];
  const actor = { post: async (url, options) => {
    posts.push({ url, options });
    return response({ jobId: 'job-2', merged: false }, '/', 202);
  } };
  const result = await acquireScan(initial(null), origin, provider, () => actor);
  assert.deepEqual(result, { jobId: 'job-2', reused: false, merged: false });
  assert.equal(posts.length, 1);
  const { url, options } = posts[0];
  assert.equal(url, origin + '/api/v1/provider-instances/local/scan-jobs');
  assert.equal(options.maxRedirects, 0);
  assert.equal(options.headers.Origin, origin);
  assert.match(options.headers['Idempotency-Key'], /^[a-f0-9-]{36}$/);
  assert.deepEqual(options.data, { mode: 'full', schemaRevision: 'r1', rootIds: ['one', 'two'], options: {} });
});

test('invalid configuration or discovery never invokes the submitter', async () => {
  const unexpected = () => assert.fail('Unexpected submission');
  for (const invalid of [{ roots: [] }, { configuration: {} }, { roots: [{ id: 'one' }, { id: 'one' }] }]) {
    await assert.rejects(acquireScan(initial(null), origin, { ...provider, ...invalid }, unexpected), /configuration/);
  }
  for (const invalid of [undefined, { ...job, status: 'unknown' }, { ...job, providerInstanceId: 'other' }]) {
    await assert.rejects(acquireScan(initial(invalid), origin, provider, unexpected), /Invalid scan status/);
  }
});

test('an ambiguous submission is never replayed or treated as successful', async () => {
  for (const reply of [response({}, '/', 503), response({}, '/', 202)]) {
    let requests = 0;
    const actor = { post: async () => { requests++; return reply; } };
    await assert.rejects(acquireScan(initial(null), origin, provider, () => actor), /submission/);
    assert.equal(requests, 1);
  }
});

test('observes discovery and job responses for only the selected origin, provider and job', async () => {
  const read = result => observedScan(result, origin, provider.id, job.jobId);
  assert.deepEqual(await read(response({ job })), job);
  assert.deepEqual(await read(response(job, '/api/v1/scan-jobs/job-1')), job);
  assert.equal(await read(response({ job: null })), null);
  assert.equal(await read(response({ job: { ...job, jobId: 'previous' } })), null);
  assert.equal(await read(response({ job }, 'https://example.invalid' + statusPath)), null);
  assert.equal(await read(response({ job }, statusPath.replace('local', 'cd'))), null);
  assert.equal(await read(response(job, '/api/v1/scan-jobs/unrelated')), null);
  await assert.rejects(read(response({}, statusPath, 503)), /503/);
  await assert.rejects(read(response({})), /Invalid scan status/);
  await assert.rejects(read(response({ job: { ...job, progress: { observed: -1 } } })), /Invalid scan status/);
});

test('opens the current settings navigation and waits for local folders without clicking refresh', async () => {
  const actions = [];
  const page = {
    goto: async url => actions.push(url),
    getByRole(role, options) {
      assert.equal(options.exact, true);
      actions.push(role + ' ' + options.name);
      return this;
    },
    click: async () => actions.push('click'),
    waitFor: async () => actions.push('wait'),
  };
  await openSources(page, origin);
  assert.deepEqual(actions, [origin + '/#/settings', 'navigation 设置分类', 'button 音乐源', 'click',
    'region 本地音乐', 'button 添加本地目录', 'wait']);
});
