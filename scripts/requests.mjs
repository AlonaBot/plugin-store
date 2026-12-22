import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const base = 'repos/' + process.env.GITHUB_REPOSITORY;
const run = (...args) => execFileSync(args[0], args.slice(1), { encoding: 'utf8' });
function api(path, method = 'GET', body) {
  const raw = execFileSync('gh', ['api', base + path, '-X', method, ...(body ? ['--input', '-'] : [])], {
    input: JSON.stringify(body),
    encoding: 'utf8',
  });
  return raw && JSON.parse(raw);
}
const bot = 'github-actions[bot]';
export const trusted = (author) => ['MEMBER', 'OWNER'].includes(author);
const key = (repo) => repo.toLowerCase();
const errorMessages = {
  'Invalid owner/repo': '仓库格式无效，请使用 owner/name / Invalid owner/repo format',
  'Missing repository': '缺少仓库地址 / Missing repository',
  'Already listed': '组件已收录 / Already listed',
  'Not listed': '组件未收录 / Not listed',
  'Approval expired': '内容或发布已变更，需维护者重新审核 / Request or release changed; re-approval required',
  'PR changed; review required': '关联 PR 已变更，需维护者人工检查 / Associated PR changed; manual review required',
  'Issue changed during review': '处理期间申请内容有变更，稍后自动重试 / Issue changed during processing; will retry',
  'main advanced': '仓库主分支已更新，请稍后重试 / Base branch updated; please retry',
};

export function formatError(error) {
  const stderr = typeof error?.stderr === 'string' ? error.stderr : error?.stderr?.toString?.('utf8');
  if (stderr?.trim()) {
    // 过滤 go run 的退出码行与 log.Fatal 时间戳，避免向提交者暴露内部命令行。
    const cleaned = stderr
      .replaceAll('\r', '')
      .split('\n')
      .map((line) => line.replace(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} /, '').trim())
      .filter((line) => line && line !== 'exit status 1')
      .join('\n');
    if (cleaned) return cleaned;
  }
  const message = String(error?.message ?? error ?? '').trim();
  if (errorMessages[message]) return errorMessages[message];
  if (message.startsWith('Duplicate component ID: ')) {
    const id = message.slice('Duplicate component ID: '.length);
    return `组件 ID 冲突（\`${id}\`）/ Duplicate component ID (\`${id}\`)`;
  }
  if (message.startsWith('CI failed: ')) {
    return `自动校验失败 / CI check failed：${message.slice('CI failed: '.length)}`;
  }
  return message;
}

export function parse(body) {
  const fields = new Map(
    body
      .replaceAll('\r', '')
      .split(/^### /m)
      .slice(1)
      .map((part) => {
        const [name, ...lines] = part.split('\n');
        return [name.trim(), lines.join('\n').trim()];
      }),
  );
  const repo = fields.get('仓库 / Repository');
  if (!repo) return;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some((x) => ['.', '..'].includes(x)))
    throw Error('Invalid owner/repo');
  const reason = fields.get('下架原因 / Reason');
  if (reason) return { repo, reason };
  const tags = (fields.get('标签 / Tags') || '')
    .split(/[,，]/)
    .map((x) => x.trim())
    .filter((x) => x && x !== '_No response_');
  return { repo, tags };
}

function all(path) {
  return JSON.parse(run('gh', 'api', '--paginate', '--slurp', base + path)).flat();
}
function report(n, message) {
  const path = '/issues/' + n + '/comments';
  const marker = '<!-- store-review -->\n';
  const comment = all(path + '?per_page=100').find((c) => c.user.login === bot && c.body.startsWith(marker));
  const body = marker + message;
  if (!comment) api(path, 'POST', { body });
  else if (body !== comment.body) api('/issues/comments/' + comment.id, 'PATCH', { body });
}

export function change(index, request) {
  const { repo, role, tags, reason } = request;
  const exists = index.plugins.some((p) => key(p.repo) === key(repo));
  if (exists !== Boolean(reason)) throw Error(exists ? 'Already listed' : 'Not listed');
  return {
    ...index,
    plugins: reason
      ? index.plugins.filter((p) => key(p.repo) !== key(repo))
      : [...index.plugins, { repo, role, tags }],
  };
}

function review(request, index) {
  if (request.reason) {
    const next = change(index, request);
    return { next, summary: `下架申请 / Removal request：\`${request.repo}\`` };
  }
  if (index.plugins.some((p) => key(p.repo) === key(request.repo))) throw Error('Already listed');
  run('go', 'run', './cmd/storegen', '-inspect', request.repo, '-out', 'review.json');
  const [item] = JSON.parse(readFileSync('review.json')).items;
  const previous = JSON.parse(readFileSync(process.env.STORE_PREVIOUS));
  if (previous.items.some((p) => p.id === item.id && key(p.repo) !== key(item.repo)))
    throw Error('Duplicate component ID: ' + item.id);
  const next = change(index, { repo: item.repo, role: item.role, tags: request.tags });
  const assets = item.assets.map((a) => `- \`${a.name}\``).join('\n');
  const count = item.assets.length;
  return {
    next,
    item,
    summary: [
      `预检通过 / Preflight passed：\`${item.repo}\`（\`${item.id}\` · \`${item.role}\` · \`${item.version}\`）`,
      `<details>\n<summary>已校验 ${count} 个平台包 / ${count} platform ${count === 1 ? 'archive' : 'archives'} verified</summary>\n\n${assets}\n</details>`,
    ].join('\n\n'),
  };
}

function originalEditor(issue) {
  const query = 'query($id:ID!){node(id:$id){... on Issue{lastEditedAt editor{login}}}}';
  const info = JSON.parse(run('gh', 'api', 'graphql', '-f', 'query=' + query, '-f', 'id=' + issue.node_id))
    .data.node;
  return !info.lastEditedAt || info.editor?.login === issue.user.login;
}

function processIssue(issue, request, index, active, existing) {
  const n = issue.number;
  const { next, item, summary } = review(request, index);
  const path = '/issues/' + n;
  // 仅原作者提交的内容可沿用成员免审资格。
  const authorControlled =
    !issue.performed_via_github_app && trusted(issue.author_association) && originalEditor(issue);
  const events = issue.labels.some((l) => l.name === 'approved') ? all(path + '/events?per_page=100') : [];
  const approval = events.findLast((e) => e.event === 'labeled' && e.label.name === 'approved');
  const labeled = issue.labels.some((l) => l.name === 'approved');
  const permission =
    approval && labeled && api('/collaborators/' + approval.actor.login + '/permission').permission;
  const approved = ['admin', 'maintain', 'write'].includes(permission);
  const branch = 'listing/' + n + '-' + process.env.GITHUB_RUN_ID;
  const fingerprint = Buffer.from(
    JSON.stringify([request, item?.repo, item?.role, item?.release_url, item?.assets.map((a) => a.sha256)]),
  ).toString('base64url');
  const mark = '<!-- approval:' + fingerprint + ' -->';
  const comments = all(path + '/comments?per_page=100');
  const prior = comments.find((c) => c.user.login === bot && c.body.startsWith('<!-- store-review -->'));
  const changed = prior && !prior.body.includes(mark);
  if ((changed || !prior) && labeled) api(path + '/labels/approved', 'DELETE');
  const system =
    issue.user.login === bot &&
    request.reason &&
    issue.title === '[自动下架] ' + request.repo &&
    JSON.parse(readFileSync('previous/health.json'))[key(request.repo)] >= 3;
  const authorized = system || authorControlled || (approved && prior && !changed);
  const status = summary + '\n\n' + mark + '\n\n';
  if (existing) {
    if (!authorized || changed || !prior) throw Error('Approval expired');
    const diff = api('/compare/main...' + existing.head.sha);
    const content = api('/contents/index.json?ref=' + existing.head.sha);
    if (
      existing.base.ref !== 'main' ||
      diff.behind_by ||
      diff.files.length !== 1 ||
      diff.files[0].filename !== 'index.json' ||
      !isDeepStrictEqual(JSON.parse(Buffer.from(content.content, 'base64')), next) ||
      !diff.commits.at(-1).commit.message.endsWith(mark)
    )
      throw Error('PR changed; review required');
    const latest = api(path);
    if (latest.state !== 'open' || latest.updated_at !== issue.updated_at)
      throw Error('Issue changed during review');
    const result = api('/pulls/' + existing.number + '/merge', 'PUT', {
      sha: existing.head.sha,
      merge_method: 'squash',
    });
    if (!result.merged) throw Error(result.message);

    return true;
  }
  if (!authorized || active) {
    report(
      n,
      status +
        (authorized
          ? '已通过审核，等待自动处理 / Approved, queued'
          : '等待维护者审核 / Pending maintainer review'),
    );
    return;
  }
  const title = 'feat(index): ' + (request.reason ? '下架' : '收录') + '组件 ' + request.repo;
  const template = readFileSync('.github/PULL_REQUEST_TEMPLATE.md', 'utf8')
    .split('## 检查清单')
    .pop()
    .replaceAll('- [ ]', '- [x]');
  const body =
    'Closes #' +
    n +
    '\n\n## 变更与原因\n' +
    title +
    '\n## 验证\n' +
    summary +
    '\n## 兼容性与风险\n仅变更索引条目，可回退提交。\n## 检查清单' +
    template;
  const main = api('/branches/main').commit.sha;
  if (run('git', 'rev-parse', 'HEAD').trim() !== main) throw Error('main advanced');
  const tree = api('/git/trees', 'POST', {
    base_tree: api('/git/commits/' + main).tree.sha,
    tree: [
      {
        path: 'index.json',
        mode: '100644',
        type: 'blob',
        content:
          JSON.stringify(next, null, 2).replace(/"tags": \[[^\]]*\]/g, (s) =>
            s.replace(/\n +/g, ' ').replace('[ ', '[').replace(' ]', ']'),
          ) + '\n',
      },
    ],
  });
  const commit = api('/git/commits', 'POST', {
    message: title + '\n\n' + mark,
    parents: [main],
    tree: tree.sha,
  });
  api('/git/refs', 'POST', { ref: 'refs/heads/' + branch, sha: commit.sha });
  const pr = api('/pulls', 'POST', { head: branch, base: 'main', title, body });
  report(n, status + `处理中 / Processing：#${pr.number}`);
  api('/actions/workflows/listing-ci.yml/dispatches', 'POST', {
    ref: branch,
    inputs: { pr: String(pr.number) },
  });
  return true;
}

function list(resource) {
  return all('/' + resource + '?state=open&per_page=100');
}

function main() {
  const index = JSON.parse(readFileSync('index.json'));

  const health = JSON.parse(readFileSync('previous/health.json'));
  const issues = list('issues')
    .filter((i) => !i.pull_request)
    .sort((a, b) => a.number - b.number);
  for (const { repo } of index.plugins) {
    if ((health[key(repo)] ?? 0) < 3) continue;
    const title = '[自动下架] ' + repo;
    if (!issues.some((i) => i.title === title && i.user.login === bot)) {
      issues.push(
        api('/issues', 'POST', {
          title,
          body:
            '### 仓库 / Repository\n\n' +
            repo +
            '\n\n### 下架原因 / Reason\n\n仓库归档、私有或连续三次不可公开访问 / Repository archived, private, or unreachable 3 times',
        }),
      );
    }
  }
  const seen = new Map();
  const prs = list('pulls').filter((p) => p.user.login === bot && /^listing\/\d+-\d+$/.test(p.head.ref));
  for (const pr of prs) {
    if (
      !pr.draft &&
      !issues.some(
        (i) =>
          pr.head.ref.startsWith('listing/' + i.number + '-') && i.body?.includes('### 仓库 / Repository'),
      )
    ) {
      run('gh', 'pr', 'ready', String(pr.number), '--undo');
      pr.draft = true;
    }
  }
  let active = prs.some((pr) => !pr.draft);
  for (const issue of issues) {
    const n = issue.number;
    const existing = prs.find((p) => p.head.ref.startsWith('listing/' + n + '-'));
    if (!issue.body?.includes('### 仓库 / Repository')) continue;
    try {
      const request = parse(issue.body);
      if (!request) throw Error('Missing repository');
      const id = Boolean(request.reason) + ':' + key(request.repo);
      if (seen.has(id) && issue.user.login !== bot) {
        report(n, `重复申请，见 #${seen.get(id)} / Duplicate request, see #${seen.get(id)}`);
        api('/issues/' + n, 'PATCH', { state: 'closed' });
        continue;
      }
      seen.set(id, n);
      if (existing?.draft) continue;
      if (existing) {
        const validation = api('/actions/workflows/listing-ci.yml/runs?head_sha=' + existing.head.sha)
          .workflow_runs[0];
        if (!validation) {
          api('/actions/workflows/listing-ci.yml/dispatches', 'POST', {
            ref: existing.head.ref,
            inputs: { pr: String(existing.number) },
          });
          continue;
        }
        if (validation.status !== 'completed') continue;
        if (validation.conclusion !== 'success') throw Error('CI failed: ' + validation.html_url);
      }
      if (processIssue(issue, request, index, active, existing)) {
        if (existing) {
          existing.merged = true;
          api('/actions/workflows/store.yml/dispatches', 'POST', { ref: 'main' });
          return;
        }
        active = true;
      }
    } catch (error) {
      if (existing?.merged) throw error;
      if (existing && !existing.draft) {
        run('gh', 'pr', 'ready', String(existing.number), '--undo');
        api('/issues/' + existing.number + '/comments', 'POST', {
          body: '自动校验或合并失败，请检查关联申请 #' + n + ' 和本次运行记录。',
        });
        active = false;
      }
      const detail = formatError(error);
      const failure = detail.includes('\n')
        ? `检查未通过 / Check failed：\n\n    ${detail.replaceAll('\n', '\n    ')}`
        : `检查未通过 / Check failed：${detail}`;
      report(
        n,
        `${failure}\n\n` +
          '修改本 Issue 会自动重检；若更新了 Release，请回复 `/recheck`。\n' +
          'Edit this issue to recheck automatically, or comment `/recheck` after updating the Release.',
      );
      console.error(error);
      process.exitCode = 1;
    }
  }
}
if (import.meta.main) main();
