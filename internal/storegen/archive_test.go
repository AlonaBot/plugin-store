package storegen

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/AlonaBot/plugin-store/internal/pluginindex"
)

func buildTestArchive(t *testing.T, manifestYAML string) ([]byte, string) {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	files := map[string][]byte{
		"plugin.yaml": []byte(manifestYAML),
		"component":   []byte("bin"),
	}
	for name, body := range files {
		if err := tw.WriteHeader(&tar.Header{
			Name:     name,
			Mode:     0o644,
			Size:     int64(len(body)),
			Typeflag: tar.TypeReg,
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write(body); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	raw := buf.Bytes()
	sum := sha256.Sum256(raw)
	return raw, hex.EncodeToString(sum[:])
}

func TestVerifyPackagesDetectsRoleAndRejectsMismatch(t *testing.T) {
	linuxManifest := `manifest_version: 1
id: alonabot-agent-demo
name: Demo Agent
version: 1.0.0
role: agent
source: github.com/Acme/alonabot-agent-demo
os: linux
arch: amd64
entrypoint: component
protocol_min_major: 3
protocol_max_major: 3
required_capabilities: []
`
	darwinManifest := `manifest_version: 1
id: alonabot-agent-demo
name: Demo Agent
version: 1.0.0
role: agent
source: github.com/Acme/alonabot-agent-demo
os: darwin
arch: arm64
entrypoint: component
protocol_min_major: 3
protocol_max_major: 3
required_capabilities: []
`
	mismatchManifest := `manifest_version: 1
id: alonabot-plugin-demo
name: Demo Agent
version: 1.0.0
role: plugin
source: github.com/Acme/alonabot-agent-demo
os: darwin
arch: arm64
entrypoint: component
protocol_min_major: 3
protocol_max_major: 3
required_capabilities: []
`
	linuxTar, linuxSum := buildTestArchive(t, linuxManifest)
	darwinTar, darwinSum := buildTestArchive(t, darwinManifest)
	badTar, badSum := buildTestArchive(t, mismatchManifest)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/linux.tar.gz":
			_, _ = w.Write(linuxTar)
		case "/darwin.tar.gz":
			_, _ = w.Write(darwinTar)
		case "/bad.tar.gz":
			_, _ = w.Write(badTar)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := &client{http: srv.Client()}
	plugin := pluginindex.Plugin{Repo: "acme/alonabot-agent-demo"}

	got, err := c.verifyPackages(context.Background(), plugin, entry{
		Repo:    plugin.Repo,
		Version: "1.0.0",
		Assets: []asset{
			{Name: "alonabot-agent-demo-1.0.0-linux-amd64.tar.gz", OS: "linux", Arch: "amd64", URL: srv.URL + "/linux.tar.gz", Size: int64(len(linuxTar)), SHA256: linuxSum},
			{Name: "alonabot-agent-demo-1.0.0-darwin-arm64.tar.gz", OS: "darwin", Arch: "arm64", URL: srv.URL + "/darwin.tar.gz", Size: int64(len(darwinTar)), SHA256: darwinSum},
		},
	}, "", "v1.0.0")
	if err != nil {
		t.Fatalf("verifyPackages auto-detect failed: %v", err)
	}
	if got.Role != "agent" {
		t.Fatalf("expected detected role agent, got %q", got.Role)
	}
	if got.Repo != "Acme/alonabot-agent-demo" {
		t.Fatalf("expected canonical repo casing, got %q", got.Repo)
	}

	_, err = c.verifyPackages(context.Background(), plugin, entry{
		Repo:    plugin.Repo,
		Version: "1.0.0",
		Assets: []asset{
			{Name: "alonabot-agent-demo-1.0.0-linux-amd64.tar.gz", OS: "linux", Arch: "amd64", URL: srv.URL + "/linux.tar.gz", Size: int64(len(linuxTar)), SHA256: linuxSum},
			{Name: "alonabot-agent-demo-1.0.0-darwin-arm64.tar.gz", OS: "darwin", Arch: "arm64", URL: srv.URL + "/bad.tar.gz", Size: int64(len(badTar)), SHA256: badSum},
		},
	}, "", "v1.0.0")
	if err == nil {
		t.Fatal("expected error when archives disagree on id/role")
	}
}
