import { readFileSync, writeFileSync, existsSync } from 'node:fs';

// 只累计仓库级 404。查询失败中断连续计数，发布包失败由生成器单独处理。
export async function inspect(repo, previous) {
  const res = await fetch('https://api.github.com/repos/' + repo, {
    headers: { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN },
  });
  if (res.status === 404) return previous + 1;
  if (!res.ok) throw Error(res.status + ' ' + (await res.text()));
  const data = await res.json();
  return data.archived || data.private ? 3 : 0;
}

if (import.meta.main) {
  const previous = 'previous/health.json';
  const health = existsSync(previous) ? JSON.parse(readFileSync(previous)) : {};
  const next = {};
  const refresh = [];
  const { plugins } = JSON.parse(readFileSync('index.json'));
  const slot = new Date().getUTCHours() % 6;
  const scheduled = process.env.GITHUB_EVENT_NAME === 'schedule';
  // 每小时轮询六分之一，分散 GitHub API 配额开销。
  for (const [i, { repo }] of plugins.entries()) {
    const key = repo.toLowerCase();
    next[key] = health[key] ?? 0;
    if (!scheduled || i % 6 !== slot) continue;
    try {
      next[key] = await inspect(repo, next[key]);
      if (!next[key]) refresh.push(key);
    } catch (error) {
      console.error(repo, error);
      next[key] = 0;
    }
  }
  writeFileSync('dist/health.json', JSON.stringify(next));
  writeFileSync('refresh.txt', refresh.join('\n'));
}
