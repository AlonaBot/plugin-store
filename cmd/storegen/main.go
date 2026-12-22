// Command storegen 把 index.json 展开为商店增量更新使用的完整快照 snapshot.json，
// 或在收录预检模式下检查单个仓库并从包内 plugin.yaml 自动识别组件角色。
package main

import (
	"context"
	"flag"
	"log"

	"github.com/AlonaBot/plugin-store/internal/storegen"
)

func main() {
	indexPath := flag.String("index", "index.json", "source index path")
	inspectRepo := flag.String("inspect", "", "inspect a single owner/repo and detect role from plugin.yaml")
	out := flag.String("out", "dist/snapshot.json", "output path")
	flag.Parse()

	var err error
	if *inspectRepo != "" {
		err = storegen.Inspect(context.Background(), *inspectRepo, *out)
	} else {
		err = storegen.Generate(context.Background(), *indexPath, *out)
	}
	if err != nil {
		log.Fatal(err)
	}
}
