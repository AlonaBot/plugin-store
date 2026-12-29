#!/usr/bin/env bash
set -euo pipefail
go vet ./...
go test ./...
node --test scripts/*.test.mjs
git clone --depth 1 --branch index "https://github.com/$GITHUB_REPOSITORY.git" previous
mkdir dist
node scripts/monitor.mjs
if test -f previous/snapshot.json; then
  export STORE_PREVIOUS=previous/snapshot.json
  # 收录机器人的 PR 校验也由 workflow_dispatch 触发，仍按增量生成。
  if [[ ${GITHUB_EVENT_NAME:-} != workflow_dispatch || ${GITHUB_WORKFLOW:-} == 'Listing validation' ]]; then
    export STORE_INCREMENTAL=1
  fi
fi
STORE_REFRESH="$(cat refresh.txt)" go run ./cmd/storegen -out dist/snapshot.json
node scripts/publish.mjs dist
