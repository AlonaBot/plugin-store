package storegen

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/AlonaBot/AlonaBot/contracts/manifest"
	"github.com/AlonaBot/plugin-store/internal/pluginindex"
)

const (
	archiveExpandedBytes = 256 << 20
	archiveFileBytes     = 128 << 20
	archiveEntries       = 2048
	manifestBytes        = 256 << 10
	iconBytes            = 1 << 20
)

func (c *client) verifyPackages(ctx context.Context, plugin pluginindex.Plugin, value entry, oldID, tag string) (entry, error) {
	for _, pkg := range value.Assets {
		archive, err := c.get(ctx, pkg.URL, "application/octet-stream", archiveBytes)
		if err != nil {
			return value, err
		}
		sum := sha256.Sum256(archive)
		if int64(len(archive)) != pkg.Size || hex.EncodeToString(sum[:]) != pkg.SHA256 {
			return value, fmt.Errorf("asset %s does not match its size or sha256", pkg.Name)
		}
		declaration, icon, err := readManifest(archive)
		if err != nil {
			return value, fmt.Errorf("%s: %w", pkg.Name, err)
		}
		m := declaration.Manifest
		if m.OS != pkg.OS || m.Arch != pkg.Arch {
			return value, fmt.Errorf("platform mismatch: %s", pkg.Name)
		}
		if m.Assets != "" {
			html, err := archiveFile(archive, m.Assets+"/index.html", archiveFileBytes)
			if err != nil {
				return value, err
			}
			if len(html) == 0 {
				return value, fmt.Errorf("missing WebUI index in %s", pkg.Name)
			}
		}
		if m.Entrypoint != "" {
			body, err := archiveFile(archive, m.Entrypoint, archiveFileBytes)
			if err != nil {
				return value, err
			}
			if len(body) == 0 {
				return value, fmt.Errorf("missing entrypoint %s in %s", m.Entrypoint, pkg.Name)
			}
		}
		if value.ID != "" && value.ID != m.ID {
			return value, errors.New("inconsistent component IDs")
		}
		if oldID != "" && oldID != m.ID {
			return value, fmt.Errorf("component id changed from %s to %s", oldID, m.ID)
		}
		switch {
		case value.Role != "" && string(m.Role) != value.Role:
			return value, fmt.Errorf("package role %q does not match expected role %q", m.Role, value.Role)
		case m.Version != value.Version:
			return value, errors.New("package version does not match the release tag")
		case !strings.EqualFold(m.Source, "github.com/"+plugin.Repo):
			return value, fmt.Errorf("package source %q does not match repository %s", m.Source, plugin.Repo)
		}
		if value.Role == "" {
			value.Role = string(m.Role)
		}
		if !strings.HasPrefix(pkg.Name, m.ID+"-"+m.Version+"-") {
			return value, fmt.Errorf("archive %s does not match package id %s", pkg.Name, m.ID)
		}
		// 安装来源用包内声明的规范大小写：Core 会逐字比较。
		value.Repo = strings.TrimPrefix(m.Source, "github.com/")
		value.AdapterID = m.AdapterID
		value.ID, value.Name, value.Description, value.Author = m.ID, m.Name, m.Description, m.Author
		if icon != nil {
			value.IconURL = "https://raw.githubusercontent.com/" + value.Repo + "/" + tag + "/" + m.Icon
		}
	}
	return value, nil
}

func readManifest(archive []byte) (*manifest.Result, []byte, error) {
	declaration, err := archiveFile(archive, "plugin.yaml", manifestBytes)
	if err != nil {
		return nil, nil, err
	}
	if declaration == nil {
		return nil, nil, errors.New("archive has no plugin.yaml")
	}
	parsed, err := manifest.Parse(declaration)
	if err != nil {
		return nil, nil, err
	}
	if parsed.Manifest.Icon == "" {
		return parsed, nil, nil
	}
	icon, err := archiveFile(archive, parsed.Manifest.Icon, iconBytes)
	return parsed, icon, err
}

// archiveFile 在受限展开下读取一个常规文件；不存在时返回 nil。
func archiveFile(archive []byte, name string, limit int64) ([]byte, error) {
	compressed, err := gzip.NewReader(bytes.NewReader(archive))
	if err != nil {
		return nil, err
	}
	defer compressed.Close()
	expanded := &io.LimitedReader{R: compressed, N: archiveExpandedBytes + 1}
	reader := tar.NewReader(expanded)
	var content []byte
	for count := 0; ; count++ {
		header, err := reader.Next()
		if expanded.N == 0 {
			return nil, fmt.Errorf("archive expanded content exceeds %d bytes", archiveExpandedBytes)
		}
		if errors.Is(err, io.EOF) {
			return content, nil
		}
		if err != nil {
			return nil, err
		}
		if count >= archiveEntries {
			return nil, fmt.Errorf("archive exceeds %d entries", archiveEntries)
		}
		if header.Size > archiveFileBytes {
			return nil, fmt.Errorf("archive file %s exceeds %d bytes", header.Name, archiveFileBytes)
		}
		if header.Typeflag != tar.TypeReg || header.Name != name {
			continue
		}
		content, err = io.ReadAll(io.LimitReader(reader, limit+1))
		if err != nil {
			return nil, err
		}
		if int64(len(content)) > limit {
			return nil, fmt.Errorf("archive file %s exceeds %d bytes", name, limit)
		}
	}
}
