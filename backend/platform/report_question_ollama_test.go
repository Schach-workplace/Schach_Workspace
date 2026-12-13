package platform

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/netip"
	"strings"
	"testing"
	"time"
)

type reportOllamaRoundTrip func(*http.Request) (*http.Response, error)

func (f reportOllamaRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestReportOllamaPrivateBoundary(t *testing.T) {
	profile := ReportOllamaProfile{
		Network: netip.MustParsePrefix("172.29.12.0/24"), Version: "0.40.6",
		Model: "fixture:router", Digest: strings.Repeat("a", 64),
	}
	router, err := NewReportOllama(profile)
	if err != nil {
		t.Fatal(err)
	}
	if client := router.(*reportOllama).client; client.Transport.(*http.Transport).Proxy != nil ||
		client.CheckRedirect(nil, nil) != http.ErrUseLastResponse {
		t.Fatal("report transport must use direct connections without redirects")
	}
	for _, ips := range [][]netip.Addr{
		{netip.MustParseAddr("127.0.0.1")},
		{netip.MustParseAddr("1.1.1.1")},
		{netip.MustParseAddr("172.29.13.2")},
		{netip.MustParseAddr("172.29.12.2"), netip.MustParseAddr("172.29.12.3")},
	} {
		if _, err := reportOllamaAddress(ips, profile.Network); err == nil {
			t.Fatalf("accepted non-pinned or ambiguous address %v", ips)
		}
	}
	if _, err := reportOllamaAddress([]netip.Addr{netip.MustParseAddr("172.29.12.2")}, profile.Network); err != nil {
		t.Fatalf("rejected isolated address: %v", err)
	}
	profile.Network = netip.MustParsePrefix("8.8.8.0/24")
	if _, err := NewReportOllama(profile); err == nil {
		t.Fatal("allowed a public model network")
	}
}

func TestReportOllamaKeepsSeparateChatAndReportDeadlines(t *testing.T) {
	router, err := NewReportOllama(ReportOllamaProfile{
		Network: netip.MustParsePrefix("172.29.12.0/24"), Version: "0.40.6",
		Model: "fixture:router", Digest: strings.Repeat("a", 64),
	})
	if err != nil {
		t.Fatal(err)
	}
	provider := router.(*reportOllama)
	for _, tc := range []struct {
		name    string
		propose func(context.Context, string) (json.RawMessage, error)
		budget  time.Duration
	}{
		{"reports", provider.ProposeReportQuestion, 750 * time.Millisecond},
		{"workspace", provider.ProposeWorkspaceQuestion, workspaceChatRoutingDeadline},
		{"project", provider.ProposeProjectQuestion, workspaceChatRoutingDeadline},
	} {
		t.Run(tc.name, func(t *testing.T) {
			start := time.Now()
			provider.client.Transport = reportOllamaRoundTrip(func(r *http.Request) (*http.Response, error) {
				deadline, ok := r.Context().Deadline()
				if !ok || deadline.Before(start.Add(tc.budget-time.Millisecond)) || deadline.After(time.Now().Add(tc.budget)) {
					t.Errorf("expected a %s request budget, got %s", tc.budget, deadline.Sub(start))
				}
				return nil, errReportOllama
			})
			_, _ = tc.propose(t.Context(), "Abhi tak kaunse kaam poore nahi hue?")
		})
	}
}

func TestReportOllamaVerifiesIdentityAndRejectsIncompleteProposals(t *testing.T) {
	digest := strings.Repeat("a", 64)
	localTags := `{"models":[{"name":"fixture:router","digest":"sha256:` + digest + `"}]}`
	good := `{"model":"fixture:router","done":true,"done_reason":"stop","message":{"content":"{\"selection\":\"overdue\"}"}}`
	for _, tc := range []struct {
		name, tags, chat string
		requests         int
		wantResult       bool
	}{
		{"verified", localTags, good, 3, true},
		{"wrong digest", strings.ReplaceAll(localTags, digest, strings.Repeat("b", 64)), good, 2, false},
		{"remote model", strings.Replace(localTags, `"name"`, `"remote_host":"example.invalid","name"`, 1), good, 2, false},
		{"unfinished", localTags, strings.Replace(good, `"stop"`, `"length"`, 1), 3, false},
		{"tool request", localTags, strings.Replace(good, `"content"`, `"tool_calls":[{}],"content"`, 1), 3, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			profile := ReportOllamaProfile{
				Network: netip.MustParsePrefix("172.29.12.0/24"), Version: "0.40.6",
				Model: "fixture:router", Digest: digest, Threads: 6,
			}
			router, err := NewReportOllama(profile)
			if err != nil {
				t.Fatal(err)
			}
			requests := 0
			router.(*reportOllama).client.Transport = reportOllamaRoundTrip(func(r *http.Request) (*http.Response, error) {
				requests++
				if r.URL.Host != reportOllamaHost {
					t.Fatalf("unexpected host %s", r.URL.Host)
				}
				raw := ""
				switch r.Method + " " + r.URL.Path {
				case "GET /api/version":
					raw = `{"version":"0.40.6"}`
				case "GET /api/tags":
					raw = tc.tags
				case "POST /api/chat":
					var request struct {
						Messages []map[string]string `json:"messages"`
						Tools    json.RawMessage     `json:"tools"`
						Stream   bool                `json:"stream"`
						Options  map[string]int      `json:"options"`
					}
					if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
						t.Fatal(err)
					}
					if len(request.Messages) != 2 || request.Messages[1]["content"] != "Which tasks are late?" ||
						request.Stream || request.Tools != nil || request.Options["num_thread"] != 6 {
						t.Fatalf("unexpected routing request: %+v", request)
					}
					raw = tc.chat
				default:
					t.Fatalf("unexpected path %s", r.URL.Path)
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(raw))}, nil
			})
			got, err := router.ProposeReportQuestion(t.Context(), "Which tasks are late?")
			if requests != tc.requests || (err == nil) != tc.wantResult ||
				tc.wantResult && string(got) != `{"selection":"overdue"}` {
				t.Fatalf("calls=%d proposal=%s error=%v", requests, got, err)
			}
		})
	}
}
