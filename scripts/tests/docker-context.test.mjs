import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { matchesGlob } from 'node:path/posix';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');

test('Docker build context includes every explicitly copied local file', () => {
  // 此仓库从空上下文逐项放行文件及子树。多阶段镜像中的路径由对应构建阶段产生。
  const rules = read('.dockerignore').split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
  assert.equal(rules.shift(), '**');
  assert.ok(rules.every(line => line.startsWith('!')), 'Expected a Docker context allowlist');
  const files = [];
  for (const [, args] of read('docker/Dockerfile').matchAll(/^COPY\s+(.+)$/gmi)) {
    const parts = args.trim().split(/\s+/);
    if (parts.some(part => part.startsWith('--from='))) continue;
    for (const source of parts.slice(0, -1)) {
      if (source.startsWith('--') || source.endsWith('/')) continue;
      files.push(source);
      assert.ok(rules.some(line => matchesGlob(source, line.slice(1))), `Excluded by .dockerignore: ${source}`);
      assert.ok(statSync(new URL(source, root)).isFile(), `Missing input: ${source}`);
    }
  }
  assert.ok(files.includes('docker/entrypoint.sh'));
  assert.ok(files.includes('docker/musicfs.plugin.decoder.ffmpeg.yaml'));
});

test('Docker entrypoint has a Linux shell shebang and LF line endings', () => {
  const entrypoint = read('docker/entrypoint.sh');
  assert.ok(entrypoint.startsWith('#!/bin/sh\n'));
  assert.ok(!entrypoint.includes('\r'), 'Expected LF line endings in the entrypoint');
});
