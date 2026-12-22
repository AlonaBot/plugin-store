// Command storegen 把 index.json 展开为商店增量更新使用的完整快照 snapshot.json。
package main

import (
	"context"
	"flag"
	"log"

	"github.com/AlonaBot/plugin-store/internal/storegen"
)

func main() {
	indexPath := flag.String("index", "index.json", "source index path")
	out := flag.String("out", "dist/snapshot.json", "output path")
	flag.Parse()
	if err := storegen.Generate(context.Background(), *indexPath, *out); err != nil {
		log.Fatal(err)
	}
}
