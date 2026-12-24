// Package storegen 生成组件商店快照并校验发布归档。
package storegen

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/AlonaBot/plugin-store/internal/pluginindex"
)

// store 是 snapshot.json 的顶层结构，字段名与 WebUI 商店接口一致。
type store struct {
	Version     int          `json:"version"`
	GeneratedAt string       `json:"generated_at"`
	Items       []entry      `json:"items"`
	Errors      []entryError `json:"errors"`
}

type entry struct {
	AdapterID   string   `json:"adapter_id,omitempty"`
	Repo        string   `json:"repo"`
	Role        string   `json:"role"`
	Tags        []string `json:"tags"`
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Description string   `json:"description,omitempty"`
	Version     string   `json:"version"`
	Author      string   `json:"author,omitempty"`
	Stars       *int     `json:"stars,omitempty"`
	IconURL     string   `json:"icon_url,omitempty"`
	ReleaseURL  string   `json:"release_url"`
	PublishedAt string   `json:"published_at"`
	Assets      []asset  `json:"assets"`
}

// asset 是一个平台归档；静态 WebUI 的 OS 与 Arch 为 any。
type asset struct {
	Name   string `json:"name"`
	OS     string `json:"os"`
	Arch   string `json:"arch"`
	URL    string `json:"url"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type entryError struct {
	Repo  string `json:"repo"`
	Error string `json:"error"`
}

// Generate 按索引生成快照，更新失败的条目沿用上次通过校验的版本。
func Generate(ctx context.Context, indexPath, out string) error {
	raw, err := os.ReadFile(indexPath)
	if err != nil {
		return err
	}
	index, err := pluginindex.Parse(raw)
	if err != nil {
		return err
	}
	c := &client{http: &http.Client{Timeout: requestTimeout}, token: os.Getenv("GITHUB_TOKEN")}
	result := store{Version: 2, GeneratedAt: time.Now().UTC().Format(time.RFC3339), Items: []entry{}, Errors: []entryError{}}
	previous := map[string]entry{}
	if file := os.Getenv("STORE_PREVIOUS"); file != "" {
		data, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		var snapshot store
		if err = json.Unmarshal(data, &snapshot); err != nil {
			return err
		}
		if snapshot.Version == 2 {
			for _, item := range snapshot.Items {
				previous[strings.ToLower(item.Repo)] = item
			}
		}
	}
	refresh := map[string]bool{}
	for _, repo := range strings.Fields(os.Getenv("STORE_REFRESH")) {
		refresh[repo] = true
	}
	ids := map[string]string{}
	for _, plugin := range index.Plugins {
		old := previous[strings.ToLower(plugin.Repo)]
		value := old
		value.Tags = plugin.Tags
		var err error
		if old.ID == "" || old.Role != string(plugin.Role) || os.Getenv("STORE_INCREMENTAL") == "" || refresh[strings.ToLower(plugin.Repo)] {
			value, err = c.entry(ctx, plugin, old)
		}
		if err != nil {
			log.Printf("%s: %v", plugin.Repo, err)
			result.Errors = append(result.Errors, entryError{Repo: plugin.Repo, Error: err.Error()})
			if old.ID == "" || old.Role != string(plugin.Role) {
				return err
			}
			value = old
			value.Tags = plugin.Tags
		}
		if value.Tags == nil {
			value.Tags = []string{}
		}
		if prior, ok := ids[value.ID]; ok {
			return fmt.Errorf("duplicate id %s: %s and %s", value.ID, prior, value.Repo)
		}
		ids[value.ID] = value.Repo
		result.Items = append(result.Items, value)
	}
	encoded, err := json.MarshalIndent(result, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(out, append(encoded, '\n'), 0o644); err != nil {
		return err
	}
	log.Printf("wrote %s: %d items, %d errors", out, len(result.Items), len(result.Errors))
	return nil
}

// Inspect 检查单个仓库的最新正式 Release 与全部平台归档，从包内 plugin.yaml 自动识别组件角色与规范仓库名，
// 并按 snapshot.json 相同结构输出单条目结果，供收录预检脚本消费。
func Inspect(ctx context.Context, repo, out string) error {
	parts := strings.Split(repo, "/")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" || parts[0] == "." || parts[0] == ".." || parts[1] == "." || parts[1] == ".." {
		return fmt.Errorf("invalid repository %q", repo)
	}
	c := &client{http: &http.Client{Timeout: requestTimeout}, token: os.Getenv("GITHUB_TOKEN")}
	value, err := c.entry(ctx, pluginindex.Plugin{Repo: repo}, entry{})
	if err != nil {
		return err
	}
	result := store{
		Version:     2,
		GeneratedAt: time.Now().UTC().Format(time.RFC3339),
		Items:       []entry{value},
		Errors:      []entryError{},
	}
	encoded, err := json.MarshalIndent(result, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(out, append(encoded, '\n'), 0o644); err != nil {
		return err
	}
	log.Printf("inspected %s: id=%s role=%s version=%s", value.Repo, value.ID, value.Role, value.Version)
	return nil
}
