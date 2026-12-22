package storegen

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// 远端内容不可信；与 WebUI 原先在线抓取时的上限一致。
const (
	requestTimeout = 60 * time.Second
	metadataBytes  = 1 << 20
	archiveBytes   = 64 << 20
)

type client struct {
	http  *http.Client
	token string
}

func (c *client) get(ctx context.Context, address, accept string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", accept)
	if c.token != "" && strings.HasPrefix(address, "https://api.github.com/") {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	response, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	raw, readErr := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err := errors.Join(readErr, response.Body.Close()); err != nil {
		return nil, err
	}
	if int64(len(raw)) > limit {
		return nil, fmt.Errorf("GET %s: response exceeds %d bytes", address, limit)
	}
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: HTTP %d: %s", address, response.StatusCode, raw)
	}
	return raw, nil
}
