import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const base = 'repos/' + process.env.GITHUB_REPOSITORY;
const run = (...args) => execFileSync(args[0], args.slice(1), { encoding: 'utf8' });
// GitHub 偶发的 5xx 会中断整次处理，申请人也收不到提示。读取可以安全重试，写入不重试。
function gh(args, input) {
  for (let attempt = 1; ; attempt++) {
    try {
      return execFileSync('gh', args, { input, encoding: 'utf8' });
    } catch (error) {
      if (attempt === 3 || input || !/HTTP 5\d\d/.test(error.stderr)) throw error;
      run('sleep', '5');
    }
  }
}
function api(path, method = 'GET', body) {
  const args = ['api', base + path, '-X', method, ...(body ? ['--input', '-'] : [])];
  const raw = gh(args, JSON.stringify(body));
  return raw && JSON.parse(raw);
}
const bot = 'github-actions[bot]';
const key = (repo) => repo.toLowerCase();
const errorMessages = {
  'Invalid owner/repo': '请填写 owner/name 或 GitHub 仓库地址 / Enter owner/name or a GitHub repository URL',
  'Missing repository': '缺少仓库地址 / Missing repository',
  'Already listed': '组件已收录 / Already listed',
  'Not listed': '组件未收录 / Not listed',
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
  return message;
}

function normalizeRepository(input) {
  let value = input.trim();
  const scp = /^git@github\.com:(.+)$/i.exec(value);
  if (scp) value = scp[1];
  else {
    const address = /^(?:(?:https?|git\+https|ssh):\/\/)?(?:git@)?(?:www\.)?github\.com(?:\/|$)(.*)$/i.exec(value);
    if (address) value = address[1];
    else if (!/^[^/]+\/[^/]+(?:\?.*)?(?:#.*)?$/.test(value)) return value;
  }
  return value.split(/[?#]/, 1)[0].replace(/\/+$/, '').replace(/\.git$/i, '');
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
  const input = fields.get('仓库 / Repository');
  if (!input) return;
  const repo = normalizeRepository(input);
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
  return JSON.parse(gh(['api', '--paginate', '--slurp', base + path])).flat();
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
    summary: [
      `预检通过 / Preflight passed：\`${item.repo}\`（\`${item.id}\` · \`${item.role}\` · \`${item.version}\`）`,
      `<details>\n<summary>已校验 ${count} 个平台包 / ${count} platform ${count === 1 ? 'archive' : 'archives'} verified</summary>\n\n${assets}\n</details>`,
    ].join('\n\n'),
  };
}

// 在最新 main 上生成只含本次索引变更的提交，返回提交 SHA。
function commit(next, title) {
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
  return api('/git/commits', 'POST', { message: title, parents: [main], tree: tree.sha }).sha;
}

// 仓库令牌的推送不会触发 PR 工作流，需要显式运行必需检查。
function validate(pr) {
  api('/actions/workflows/listing-ci.yml/dispatches', 'POST', {
    ref: pr.head.ref,
    inputs: { pr: String(pr.number) },
  });
}

function refresh(pr, next, title) {
  const diff = api('/compare/main...' + pr.head.sha);
  // 维护者在分支上追加提交后，由维护者继续处理。
  if (diff.commits.some((c) => c.author?.login !== bot)) return;
  const content = api('/contents/index.json?ref=' + pr.head.sha).content;
  if (!diff.behind_by && isDeepStrictEqual(JSON.parse(Buffer.from(content, 'base64')), next)) {
    const runs = api('/actions/workflows/listing-ci.yml/runs?head_sha=' + pr.head.sha).workflow_runs;
    if (!runs.length) validate(pr);
    return;
  }
  api('/git/refs/heads/' + pr.head.ref, 'PATCH', { sha: commit(next, title), force: true });
  validate(pr);
}

function open(n, next, title) {
  const ref = 'listing/' + n;
  const sha = commit(next, title);
  const exists = api('/git/matching-refs/heads/' + ref).some((r) => r.ref === 'refs/heads/' + ref);
  if (exists) api('/git/refs/heads/' + ref, 'PATCH', { sha, force: true });
  else api('/git/refs', 'POST', { ref: 'refs/heads/' + ref, sha });
  const checklist = readFileSync('.github/PULL_REQUEST_TEMPLATE.md', 'utf8')
    .split('## 检查清单')
    .pop()
    .replaceAll('- [ ]', '- [x]');
  const body = [
    `Closes #${n}`,
    `## 变更与原因\n${title}`,
    `## 验证\n预检已通过，结果见 #${n} 的机器人评论。`,
    '## 兼容性与风险\n仅变更索引条目，可回退提交。',
    '## 检查清单' + checklist,
  ].join('\n\n');
  const pr = api('/pulls', 'POST', { head: ref, base: 'main', title, body });
  validate(pr);
  return pr;
}

function list(resource) {
  return all('/' + resource + '?state=open&per_page=100');
}

function main() {
  const index = JSON.parse(readFileSync('index.json'));
  const health = JSON.parse(readFileSync('previous/health.json'));
  const trigger = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH)).issue?.number;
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
  const prs = list('pulls').filter((p) => p.user.login === bot && /^listing\/\d+$/.test(p.head.ref));
  for (const pr of prs) {
    if (!issues.some((i) => pr.head.ref === 'listing/' + i.number))
      api('/pulls/' + pr.number, 'PATCH', { state: 'closed' });
  }
  const seen = new Map();
  for (const issue of issues) {
    const n = issue.number;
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
      let pr = prs.find((p) => p.head.ref === 'listing/' + n);
      // 维护者关闭 PR 即为拒绝；仅在申请被修改、重新打开或要求重检时再次创建。
      if (!pr && n !== trigger) {
        const owner = process.env.GITHUB_REPOSITORY.split('/')[0];
        if (api(`/pulls?state=closed&head=${owner}:listing/${n}`).length) continue;
      }
      const { next, summary } = review(request, index);
      const title = `feat(index): ${request.reason ? '下架' : '收录'}组件 ${request.repo}`;
      if (pr) refresh(pr, next, title);
      else pr = open(n, next, title);
      report(n, `${summary}\n\n等待维护者合并 / Waiting for a maintainer to merge：#${pr.number}`);
    } catch (error) {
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
