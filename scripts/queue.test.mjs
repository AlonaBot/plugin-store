import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

test('成员下架免审，合并前复核，明确调度快照', (t) => {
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
  writeFileSync(cwd + '/git', '#!/bin/sh\necho head\n', { mode: 0o755 });
  writeFileSync(
    cwd + '/gh',
    `#!/usr/bin/env node
const fs=require('fs');
const args=process.argv.slice(2);
const path=args.find(x=>x.startsWith('repos/'))?.slice('repos/test/store'.length);
const input=args.includes('--input')?JSON.parse(fs.readFileSync(0)):null;
const state=fs.existsSync('state')?JSON.parse(fs.readFileSync('state')):{};
const issue={number:1,user:{login:'owner'},author_association:process.env.ROLE,labels:[],node_id:'id',state:'open',body:'### 仓库 / Repository\\nAlice/p\\n### 下架原因 / Reason\\nretired'};
const head={ref:'listing/1-7',sha:'commit'};
let out;
if(args.includes('graphql'))out={data:{node:{lastEditedAt:null}}};
else if(path.startsWith('/issues?'))out=[[issue]];
else if(path.startsWith('/pulls?'))out=[state.pr?[{number:2,user:{login:'github-actions[bot]'},head,base:{ref:'main'}}]:[]];
else if(path.includes('/events?'))out=[[]];
else if(path.includes('/comments?'))out=[state.comment?[state.comment]:[]];
else if(path==='/issues/1/comments'||path==='/issues/comments/3')out=state.comment={id:3,user:{login:'github-actions[bot]'},body:input.body};
else if(path==='/branches/main')out={commit:{sha:'head'}};
else if(path==='/git/commits/head')out={tree:{sha:'base'}};
else if(path==='/git/trees'){state.content=input.tree[0].content;out={sha:'tree'};}
else if(path==='/git/commits'){state.commit=input;out={sha:'commit'};}
else if(path==='/git/refs')out={};
else if(path==='/pulls')out=state.pr={number:2};
else if(path.endsWith('/dispatches'))out=state.dispatch=path;
else if(path.includes('/runs?'))out={workflow_runs:[{status:'completed',conclusion:'success'}]};
else if(path==='/compare/main...commit')out={files:[{filename:'index.json'}],commits:[{commit:state.commit}]};
else if(path.startsWith('/contents/'))out={content:Buffer.from(state.content).toString('base64')};
else if(path==='/issues/1')out=issue;
else if(path==='/pulls/2/merge')out=state.result={merged:input.sha==='commit'};
else throw Error(JSON.stringify(args));
fs.writeFileSync('state',JSON.stringify(state));console.log(JSON.stringify(out));`,
    { mode: 0o755 },
  );
  function run(role) {
    execFileSync(process.execPath, [resolve('scripts/requests.mjs')], {
      cwd,
      env: {
        PATH: cwd + ':' + process.env.PATH,
        GITHUB_REPOSITORY: 'test/store',
        ROLE: role,
        GITHUB_RUN_ID: '7',
      },
    });
    return JSON.parse(readFileSync(cwd + '/state'));
  }
  assert.equal(run('NONE').pr, undefined);
  const staged = run('MEMBER');
  assert.equal(staged.dispatch, '/actions/workflows/listing-ci.yml/dispatches');
  assert.deepEqual(JSON.parse(staged.content).plugins, []);
  const done = run('MEMBER');
  assert.equal(done.result.merged, true);
  assert.equal(done.dispatch, '/actions/workflows/store.yml/dispatches');
});
