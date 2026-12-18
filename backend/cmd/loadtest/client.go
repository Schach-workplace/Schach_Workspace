package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"syscall"
	"time"
)

// Account is one logged-in demo user. The session token is held in memory only.
type Account struct {
	Email string
	ID    string
	Token string
}

// Client is the shared HTTP client for all scenarios.
type Client struct {
	Base      string
	CompanyID string
	HTTP      *http.Client
}

func NewClient(base, company string) *Client {
	tr := &http.Transport{MaxIdleConns: 512, MaxIdleConnsPerHost: 512, IdleConnTimeout: 60 * time.Second}
	return &Client{Base: base, CompanyID: company, HTTP: &http.Client{Transport: tr, Timeout: 60 * time.Second}}
}

// apiStatusError carries the HTTP status and a short code for classification.
type apiStatusError struct {
	Status  int
	Code    string
	Message string
}

func (e *apiStatusError) Error() string { return fmt.Sprintf("HTTP %d %s", e.Status, e.Code) }

// Do sends a JSON request as the account and decodes a JSON reply into out
// (when non-nil). A non-2xx reply returns *apiStatusError.
func (c *Client) Do(ctx context.Context, a *Account, method, path string, body any, out any) (int, error) {
	var rd io.Reader
	if body != nil {
		b, e := json.Marshal(body)
		if e != nil {
			return 0, e
		}
		rd = bytes.NewReader(b)
	}
	req, e := http.NewRequestWithContext(ctx, method, c.Base+path, rd)
	if e != nil {
		return 0, e
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	c.decorate(req, a)
	return c.finish(req, out)
}

func (c *Client) decorate(req *http.Request, a *Account) {
	req.Header.Set("Origin", c.Base)
	if a != nil && a.Token != "" {
		req.AddCookie(&http.Cookie{Name: "schach_session", Value: a.Token})
	}
}

func (c *Client) finish(req *http.Request, out any) (int, error) {
	res, e := c.HTTP.Do(req)
	if e != nil {
		return 0, e
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if res.StatusCode < 200 || res.StatusCode > 299 {
		var env struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		_ = json.Unmarshal(raw, &env)
		return res.StatusCode, &apiStatusError{Status: res.StatusCode, Code: env.Error.Code, Message: env.Error.Message}
	}
	if out != nil && len(raw) > 0 {
		if e := json.Unmarshal(raw, out); e != nil {
			return res.StatusCode, e
		}
	}
	return res.StatusCode, nil
}

// Login signs the account in once and keeps the session cookie value.
func (c *Client) Login(ctx context.Context, email, password string) (*Account, string, error) {
	b, _ := json.Marshal(map[string]string{"email": email, "password": password})
	req, e := http.NewRequestWithContext(ctx, "POST", c.Base+"/api/auth/login", bytes.NewReader(b))
	if e != nil {
		return nil, "", e
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", c.Base)
	res, e := c.HTTP.Do(req)
	if e != nil {
		return nil, "", e
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode != 200 {
		return nil, "", fmt.Errorf("login for %s failed: HTTP %d", email, res.StatusCode)
	}
	var s struct {
		User struct {
			ID string `json:"id"`
		} `json:"user"`
		Companies []struct {
			ID string `json:"id"`
		} `json:"companies"`
	}
	if e := json.Unmarshal(raw, &s); e != nil {
		return nil, "", e
	}
	a := &Account{Email: email, ID: s.User.ID}
	for _, ck := range res.Cookies() {
		if ck.Name == "schach_session" {
			a.Token = ck.Value
		}
	}
	if a.Token == "" || a.ID == "" {
		return nil, "", fmt.Errorf("login for %s returned no session", email)
	}
	company := ""
	if len(s.Companies) > 0 {
		company = s.Companies[0].ID
	}
	return a, company, nil
}

func (c *Client) conv(path string, room string) string {
	return "/api/companies/" + c.CompanyID + "/conversations/" + room + path
}

// SendResult is the acknowledged message.
type SendResult struct {
	ID       string
	Sequence int64
}

// Send posts one message with a durable clientMessageId.
func (c *Client) Send(ctx context.Context, a *Account, room, clientID, body string, mentions []string) (SendResult, error) {
	in := map[string]any{"clientMessageId": clientID, "body": body}
	if len(mentions) > 0 {
		in["mentionIds"] = mentions
	}
	var out struct {
		Message struct {
			ID       string `json:"id"`
			Sequence int64  `json:"sequence"`
		} `json:"message"`
	}
	if _, e := c.Do(ctx, a, "POST", c.conv("/messages", room), in, &out); e != nil {
		return SendResult{}, e
	}
	return SendResult{ID: out.Message.ID, Sequence: out.Message.Sequence}, nil
}

// CreateRoom creates a group conversation with every other account as a member.
func (c *Client) CreateRoom(ctx context.Context, owner *Account, title string, members []*Account) (string, error) {
	ids := []string{}
	for _, m := range members {
		if m.ID != owner.ID {
			ids = append(ids, m.ID)
		}
	}
	var out struct {
		Conversation struct {
			ID string `json:"id"`
		} `json:"conversation"`
		ID string `json:"id"`
	}
	in := map[string]any{"title": title, "kind": "group", "participantIds": ids, "forwarding": "deny"}
	if _, e := c.Do(ctx, owner, "POST", "/api/companies/"+c.CompanyID+"/conversations", in, &out); e != nil {
		return "", e
	}
	if out.Conversation.ID != "" {
		return out.Conversation.ID, nil
	}
	if out.ID != "" {
		return out.ID, nil
	}
	return "", fmt.Errorf("conversation create returned no id")
}

// wsURL converts the base URL to the v2 gateway websocket address.
func (c *Client) wsURL() string {
	return "ws" + strings.TrimPrefix(c.Base, "http") + "/api/companies/" + c.CompanyID + "/connect/v2/stream"
}

// collectStrings walks decoded JSON and returns every string stored under key.
func collectStrings(v any, key string, out map[string]bool) {
	switch t := v.(type) {
	case map[string]any:
		for k, x := range t {
			if s, ok := x.(string); ok && k == key {
				out[s] = true
			}
			collectStrings(x, key, out)
		}
	case []any:
		for _, x := range t {
			collectStrings(x, key, out)
		}
	}
}

// classify maps an error to a short stable cause label using typed checks.
func classify(e error) string {
	if e == nil {
		return ""
	}
	var se *apiStatusError
	if errors.As(e, &se) {
		if se.Code != "" {
			return fmt.Sprintf("http_%d_%s", se.Status, se.Code)
		}
		return fmt.Sprintf("http_%d", se.Status)
	}
	var ne net.Error
	switch {
	case errors.Is(e, context.DeadlineExceeded) || (errors.As(e, &ne) && ne.Timeout()):
		return "timeout"
	case errors.Is(e, context.Canceled):
		return "canceled"
	case errors.Is(e, syscall.ECONNREFUSED), errors.Is(e, syscall.ECONNRESET), errors.Is(e, io.EOF), errors.Is(e, io.ErrUnexpectedEOF):
		return "connection"
	case errors.As(e, &ne):
		return "network"
	}
	return "other"
}
