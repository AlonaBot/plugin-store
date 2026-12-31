import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

test('通过检查即开 PR，main 前进后刷新，关闭后仅由申请方触发重开', (t) => {
  const cwd = mkdtempSync(tmpdir() + '/queue-');
  t.after(() => rmSync(cwd, { recursive: true }));
  mkdirSync(cwd + '/previous');
  mkdirSync(cwd + '/.github');
  cpSync('.github/PULL_REQUEST_TEMPLATE.md', cwd + '/.github/PULL_REQUEST_TEMPLATE.md');
  writeFileSync(
    cwd + '/index.json',
    JSON.stringify({ version: 1, plugins: [{ repo: 'Alice/p', role: 'plugin' }] }),
  );
  writeFileSync(cwd + '/previous/health.json', '{}');
  writeFileSync(cwd + '/sleep', '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(cwd + '/git', '#!/bin/sh\necho head\n', { mode: 0o755 });
  writeFileSync(
    cwd + '/gh',
    `#!/usr/bin/env node
const fs=require('fs');
const args=process.argv.slice(2);
const path=args.find(x=>x.startsWith('repos/')).slice('repos/test/store'.length);
const method=args.includes('-X')?args[args.indexOf('-X')+1]:'GET';
const input=args.includes('--input')?JSON.parse(fs.readFileSync(0)):null;
const state=JSON.parse(fs.readFileSync('state'));
const bot={login:'github-actions[bot]'};
const call=method+' '+path;
if(state.unavailable-->0){fs.writeFileSync('state',JSON.stringify(state));console.error('gh: unavailable (HTTP 503)');process.exit(1);}
if(method!=='GET')state.calls.push(call);
let out={};
if(path.startsWith('/issues?'))out=[state.issueClosed?[]:[{number:1,user:{login:'guest'},body:'### 仓库 / Repository\\nAlice/p\\n### 下架原因 / Reason\\nretired'}]];
else if(path.startsWith('/pulls?state=open'))out=[state.pr==='open'?[{number:2,user:bot,head:{ref:'listing/1',sha:'commit'}}]:[]];
else if(path.startsWith('/pulls?state=closed'))out=state.pr==='closed'?[{number:2}]:[];
else if(path.includes('/comments?'))out=[[]];
else if(path==='/branches/main')out={commit:{sha:'head'}};
else if(path==='/git/commits/head')out={tree:{sha:'base'}};
else if(path==='/git/trees'){state.content=input.tree[0].content;out={sha:'tree'};}
else if(path==='/git/commits')out={sha:'commit'};
else if(path.startsWith('/git/matching-refs/'))out=state.pr?[{ref:'refs/heads/listing/1'}]:[{ref:'refs/heads/listing/12'}];
else if(call==='POST /pulls'){state.pr='open';out={number:2,head:{ref:input.head}};}
else if(call==='PATCH /pulls/2')state.pr=input.state;
else if(path.startsWith('/compare/'))out={behind_by:state.behind,commits:[{author:{login:state.author}}]};
else if(path.startsWith('/contents/'))out={content:Buffer.from(state.content).toString('base64')};
else if(path.includes('/runs?'))out={workflow_runs:[{}]};
else if(!/^POST .issues.1.comments$|^(POST|PATCH) .git.refs|dispatches$/.test(call))throw Error(call);
fs.writeFileSync('state',JSON.stringify(state));console.log(JSON.stringify(out));`,
    { mode: 0o755 },
  );
  const bot = 'github-actions[bot]';
  let state = { behind: 0, author: bot };
  function run(changes, event = {}) {
    writeFileSync(cwd + '/state', JSON.stringify({ ...state, ...changes, calls: [] }));
    writeFileSync(cwd + '/event', JSON.stringify(event));
    execFileSync(process.execPath, [resolve('scripts/requests.mjs')], {
      cwd,
      env: {
        HOME: process.env.HOME,
        GOMODCACHE: process.env.GOMODCACHE,
        PATH: cwd + ':' + process.env.PATH,
        GITHUB_REPOSITORY: 'test/store',
        GITHUB_EVENT_PATH: cwd + '/event',
      },
    });
    state = JSON.parse(readFileSync(cwd + '/state'));
    return state.calls.filter((c) => !c.includes('/comments'));
  }
  const dispatch = 'POST /actions/workflows/listing-ci.yml/dispatches';
  const update = 'PATCH /git/refs/heads/listing/1';

  assert.deepEqual(run({}).slice(-3), ['POST /git/refs', 'POST /pulls', dispatch]);
  assert.deepEqual(JSON.parse(state.content).plugins, []);
  assert.deepEqual(run({}), []);
  assert.deepEqual(run({ unavailable: 2 }), []);
  assert.throws(() => run({ unavailable: 3 }), /HTTP 503/);
  assert.deepEqual(run({ behind: 1 }).slice(-2), [update, dispatch]);
  assert.deepEqual(run({ behind: 1, author: 'owner' }), []);

  assert.deepEqual(run({ pr: 'closed', behind: 0, author: bot }), []);
  assert.deepEqual(run({}, { issue: { number: 1 } }).slice(-3), [update, 'POST /pulls', dispatch]);
  assert.deepEqual(run({ issueClosed: true }), ['PATCH /pulls/2']);
});
