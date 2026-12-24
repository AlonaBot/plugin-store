package storegen

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"reflect"
	"strings"

	"github.com/AlonaBot/AlonaBot/contracts/manifest"
	"github.com/AlonaBot/plugin-store/internal/pluginindex"
)

type release struct {
	Tag         string `json:"tag_name"`
	URL         string `json:"html_url"`
	PublishedAt string `json:"published_at"`
	Assets      []struct {
		Name   string `json:"name"`
		URL    string `json:"browser_download_url"`
		Size   int64  `json:"size"`
		Digest string `json:"digest"`
	} `json:"assets"`
}

func (c *client) entry(ctx context.Context, plugin pluginindex.Plugin, old entry) (entry, error) {
	value := entry{Repo: plugin.Repo, Role: string(plugin.Role), Tags: plugin.Tags, Assets: []asset{}}
	if value.Tags == nil {
		value.Tags = []string{}
	}
	// 1. 读取最新 Release，校验发布页地址与 SemVer 标签。
	raw, err := c.get(ctx, "https://api.github.com/repos/"+plugin.Repo+"/releases/latest", "application/vnd.github+json", metadataBytes)
	if err != nil {
		return value, err
	}
	var publication release
	if err := json.Unmarshal(raw, &publication); err != nil {
		return value, fmt.Errorf("parse release: %w", err)
	}
	if !strings.EqualFold(publication.URL, "https://github.com/"+plugin.Repo+"/releases/tag/"+publication.Tag) {
		return value, fmt.Errorf("invalid release URL %q", publication.URL)
	}
	version := strings.TrimPrefix(publication.Tag, "v")
	if !manifest.ValidVersion(version) {
		return value, fmt.Errorf("invalid SemVer tag %q", publication.Tag)
	}
	value.Version, value.ReleaseURL, value.PublishedAt = version, publication.URL, publication.PublishedAt

	// 2. 收集组件归档：名称必须是 <id>-<version>-<platform>.tar.gz，地址指向本仓库本标签。

	for _, a := range publication.Assets {
		platform, ok := archivePlatform(a.Name, version)
		if !ok {
			continue
		}
		expected := "https://github.com/" + plugin.Repo + "/releases/download/" + publication.Tag + "/" + url.PathEscape(a.Name)
		if !strings.EqualFold(a.URL, expected) {
			return value, fmt.Errorf("asset %s URL %q does not match the release", a.Name, a.URL)
		}
		digest, ok := strings.CutPrefix(a.Digest, "sha256:")
		if !ok || len(digest) != sha256.Size*2 {
			return value, fmt.Errorf("asset %s has no sha256 digest", a.Name)
		}
		value.Assets = append(value.Assets, asset{Name: a.Name, OS: platform.OS, Arch: platform.Arch, URL: a.URL, Size: a.Size, SHA256: digest})
	}
	if len(value.Assets) == 0 {
		return value, errors.New("release has no component archive")
	}

	if old.Role == value.Role && old.Version == version && reflect.DeepEqual(old.Assets, value.Assets) {
		old.Tags = value.Tags
		value = old
	} else {
		value, err = c.verifyPackages(ctx, plugin, value, old.ID, publication.Tag)
		if err != nil {
			return value, err
		}
	}
	// 星数只用于排序展示。
	raw, err = c.get(ctx, "https://api.github.com/repos/"+plugin.Repo, "application/vnd.github+json", metadataBytes)
	if err != nil {
		return value, err
	}
	var repository struct {
		Stars *int `json:"stargazers_count"`
	}
	if err := json.Unmarshal(raw, &repository); err != nil {
		return value, err
	}
	value.Stars = repository.Stars
	return value, nil
}

// archivePlatform 从 <id>-<version>-<os>-<arch>.tar.gz 或 <id>-<version>-any.tar.gz 取平台。
func archivePlatform(name, version string) (manifest.Platform, bool) {
	stem, ok := strings.CutSuffix(name, ".tar.gz")
	if !ok {
		return manifest.Platform{}, false
	}
	if strings.HasSuffix(stem, "-"+version+"-any") {
		return manifest.Platform{OS: "any", Arch: "any"}, true
	}
	for _, p := range manifest.Platforms {
		if strings.HasSuffix(stem, "-"+version+"-"+p.OS+"-"+p.Arch) {
			return p, true
		}
	}
	return manifest.Platform{}, false
}
