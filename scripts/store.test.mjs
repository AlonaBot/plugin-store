import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { publish } from './publish.mjs';
import { parse, change, formatError } from './requests.mjs';

test('删除后补位、末页消失、旧版本仍可读取', (t) => {
  const dir = mkdtempSync(tmpdir() + '/catalog-');
  t.after(() => rmSync(dir, { recursive: true }));
  const read = (file) => JSON.parse(readFileSync(dir + '/' + file));
  const items = Array.from({ length: 25 }, (_, i) => ({
    repo: 'A/p' + i,
    stars: 25 - i,
    role: 'plugin',
    tags: [],
    assets: [{}],
  }));
  publish(dir, { version: 2, items }, '1-1');
  publish(dir, { version: 2, items: items.slice(1) }, '2-1');
  assert.equal(read('store.json').total, 24);
  assert.equal(read('2-1/pages/1.json').items.at(-1).repo, 'A/p12');
  assert.equal(read('1-1/pages/3.json').items.length, 1);
  assert.equal(existsSync(dir + '/2-1/pages/3.json'), false);
  assert.ok(read('search.json').items.every((p) => !p.assets && p.repo !== 'A/p0'));
});
test('按完整仓库名去重和下架', () => {
  const request = parse('### 仓库 / Repository\nA/p\n### 下架原因 / Reason\nretired');
  const index = { plugins: [{ repo: 'a/p' }, { repo: 'a/q' }] };
  assert.deepEqual(change(index, request).plugins, [{ repo: 'a/q' }]);
  assert.throws(() => change(index, { repo: 'A/P' }), /Already listed/);
  assert.throws(() => parse('### 仓库 / Repository\n../p'));
});

test('精简表单无需角色、Release 与勾选框并兼容旧字段', () => {
  const request = parse('### 仓库 / Repository\nA/p\n### 标签 / Tags\n统计, group');
  assert.deepEqual(request, { repo: 'A/p', tags: ['统计', 'group'] });
  assert.deepEqual(change({ plugins: [] }, { ...request, role: 'plugin' }).plugins, [
    { repo: 'A/p', role: 'plugin', tags: ['统计', 'group'] },
  ]);
  const legacy = parse(
    '### 仓库 / Repository\nA/p\n### 角色 / Role\nadapter\n### 标签 / Tags\n_No response_\n### Release 地址 / Release URL\nhttps://github.com/A/p/releases/tag/v1\n### 确认 / Confirmations\n- [x] a\n- [x] b\n- [x] c',
  );
  assert.deepEqual(legacy, { repo: 'A/p', tags: [] });
});

test('失败提示格式化为精简双语并隐藏内部命令行', () => {
  assert.equal(formatError(Error('Already listed')), '组件已收录 / Already listed');
  assert.equal(
    formatError(Error('Duplicate component ID: demo')),
    '组件 ID 冲突（`demo`） / Duplicate component ID (`demo`)',
  );
  assert.equal(
    formatError({
      message: 'Command failed: go run ./cmd/storegen -inspect A/p -out review.json',
      stderr: '2026/12/22 16:45:01 release has no component archive\nexit status 1\n',
    }),
    'release has no component archive',
  );
});

import { inspect } from './monitor.mjs';
test('仓库连续 404、恢复、归档和限流', async (t) => {
  const responses = [404, 404, 404, 200, 200, 429];
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(JSON.stringify({ archived: responses.length === 2 }), { status: responses.shift() }),
  );
  let count = 0;
  for (const expected of [1, 2, 3, 0, 3]) {
    count = await inspect('Alice/demo', count);
    assert.equal(count, expected);
  }
  await assert.rejects(inspect('Alice/demo', 2), /429/);
});

test('收录和下架申请将 GitHub 地址转换为索引仓库名', () => {
  const parseRepo = (url) => parse(`### 仓库 / Repository\n${url}`);
  for (const url of ['https://github.com/A/p', 'git@github.com:A/p.git', 'ssh://git@github.com/A/p?tab=readme#top'])
    assert.deepEqual(parseRepo(url), { repo: 'A/p', tags: [] });
  assert.deepEqual(parseRepo('http://www.github.com/A/p.git/\n### 下架原因 / Reason\nretired'), { repo: 'A/p', reason: 'retired' });
  for (const url of ['https://example.com/A/p', 'https://github.com/../p', 'https://github.com/A/p/issues'])
    assert.throws(() => parseRepo(url), /Invalid owner\/repo/);
});
