import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';

export function publish(dir, snapshot, revision) {
  const size = 12;
  const write = (file, data) => writeFileSync(join(dir, file), JSON.stringify(data));
  const { items, ...meta } = snapshot;
  const counts = {};
  const tags = new Set();
  const repos = [];
  const cards = items.map(({ assets, ...card }) => {
    counts[card.role] = (counts[card.role] ?? 0) + 1;
    card.tags.forEach((tag) => tags.add(tag));
    repos.push(card.repo);
    return card;
  });
  mkdirSync(join(dir, revision, 'pages'), { recursive: true });
  const search = { ...meta, items: cards };
  write('search.json', search);
  write(revision + '/search.json', search);
  cards.sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1));
  for (let i = 0; i < cards.length; i += size) {
    write(revision + '/pages/' + (i / size + 1) + '.json', { ...meta, items: cards.slice(i, i + size) });
  }
  write('store.json', {
    ...meta,
    revision,
    counts,
    tags: [...tags],
    repos,
    total: cards.length,
    page_size: size,
  });
}

if (import.meta.main) {
  const dir = process.argv[2];
  const snapshot = JSON.parse(readFileSync(join(dir, 'snapshot.json')));
  const previous = process.env.STORE_PREVIOUS && JSON.parse(readFileSync(process.env.STORE_PREVIOUS));
  if (previous && isDeepStrictEqual(previous, { ...snapshot, generated_at: previous.generated_at })) {
    // 没有内容变化时复用已发布的版本目录，仍可更新健康记录。
    writeFileSync(join(dir, 'snapshot.json'), readFileSync(process.env.STORE_PREVIOUS));
  } else {
    publish(dir, snapshot, process.env.GITHUB_RUN_ID + '-' + process.env.GITHUB_RUN_ATTEMPT);
  }
}
