#!/usr/bin/env bash
set -euo pipefail
go vet ./...
go test ./...
node --test scripts/*.test.mjs
git clone --depth 1 --branch index "https://github.com/$GITHUB_REPOSITORY.git" previous
mkdir dist
node scripts/monitor.mjs
if test -f previous/snapshot.json; then
  export STORE_PREVIOUS=previous/snapshot.json STORE_INCREMENTAL=1
fi
STORE_REFRESH="$(cat refresh.txt)" go run ./cmd/storegen -out dist/snapshot.json
node scripts/publish.mjs dist
