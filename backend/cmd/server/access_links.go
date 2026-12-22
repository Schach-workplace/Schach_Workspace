package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
)

const (
	applePath    = "/.well-known/apple-app-site-association"
	androidPath  = "/.well-known/assetlinks.json"
	workspaceApp = "com.schachengineers.workspace"
)

// Publish both associations or neither. These are public production signing
// identifiers, never a private key, upload key, debug signature or QA package.
func accessAssociations(mux *http.ServeMux, prefix, certificates string) error {
	prefix, certificates = strings.TrimSpace(prefix), strings.TrimSpace(certificates)
	if prefix == "" && certificates == "" {
		// An extensionless AASA request must not fall through to the SPA.
		mux.HandleFunc(applePath, http.NotFound)
		mux.HandleFunc(androidPath, http.NotFound)
		return nil
	}
	if !regexp.MustCompile("^[A-Z0-9]{10}$").MatchString(prefix) {
		return errors.New("access links require a ten-character WORKSPACE_APPLE_APP_ID_PREFIX")
	}
	fingerprint := regexp.MustCompile("^([0-9A-F]{2}:){31}[0-9A-F]{2}$")
	certs := strings.Split(certificates, ",")
	for i, cert := range certs {
		certs[i] = strings.ToUpper(strings.TrimSpace(cert))
		if !fingerprint.MatchString(certs[i]) {
			return errors.New("WORKSPACE_PLAY_SIGNING_SHA256 requires comma-separated, colon-delimited SHA-256 fingerprints")
		}
	}
	apple := map[string]any{"applinks": map[string]any{
		"apps":    []string{},
		"details": []any{map[string]any{"appID": prefix + "." + workspaceApp, "paths": []string{"/access-link"}}},
	}}
	android := []any{map[string]any{
		"relation": []string{"delegate_permission/common.handle_all_urls"},
		"target":   map[string]any{"namespace": "android_app", "package_name": workspaceApp, "sha256_cert_fingerprints": certs},
	}}
	for path, data := range map[string]any{applePath: apple, androidPath: android} {
		body, err := json.Marshal(data)
		if err != nil {
			return err
		}
		mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				w.Header().Set("Allow", "GET, HEAD")
				http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Cache-Control", "public, max-age=300")
			if r.Method == http.MethodGet {
				_, _ = w.Write(body)
			}
		})
	}
	return nil
}
