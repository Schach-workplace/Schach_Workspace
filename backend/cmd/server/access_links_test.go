package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

func TestAccessAssociations(t *testing.T) {
	const prefix = "TEST123456"
	fingerprint := strings.Repeat("AB:", 31) + "CD"
	for _, pair := range [][2]string{{"", fingerprint}, {prefix, ""}, {"bad", fingerprint}, {prefix, "not-a-fingerprint"}, {prefix, fingerprint + ","}} {
		if err := accessAssociations(http.NewServeMux(), pair[0], pair[1]); err == nil {
			t.Error("incomplete or malformed identity accepted")
		}
	}
	for _, enabled := range []bool{false, true} {
		mux := http.NewServeMux()
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { http.Error(w, "SPA", 418) })
		team, keys := "", ""
		if enabled {
			team, keys = prefix, strings.ToLower(fingerprint)+", "+strings.Repeat("EF:", 31)+"00"
		}
		if err := accessAssociations(mux, team, keys); err != nil {
			t.Fatal(err)
		}
		server := httptest.NewServer(mux)
		defer server.Close()
		for _, path := range []string{applePath, androidPath} {
			res, err := server.Client().Get(server.URL + path)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			if !enabled {
				if res.StatusCode != 404 {
					t.Fatal("disabled route served SPA")
				}
				continue
			}
			if res.StatusCode != 200 || res.Header.Get("Content-Type") != "application/json" || res.Request.URL.Path != path {
				t.Fatalf("invalid response for %s", path)
			}
			decoder := json.NewDecoder(res.Body)
			if path == applePath {
				var doc struct {
					Applinks struct {
						Details []struct {
							AppID string
							Paths []string
						}
					}
				}
				if decoder.Decode(&doc) != nil || len(doc.Applinks.Details) != 1 {
					t.Fatal("invalid AASA")
				}
				item := doc.Applinks.Details[0]
				if item.AppID != prefix+".com.schachengineers.workspace" || !slices.Equal(item.Paths, []string{"/access-link"}) {
					t.Fatal("wrong Apple scope")
				}
			} else {
				var doc []struct {
					Relation []string
					Target   struct {
						Namespace string
						Package   string   `json:"package_name"`
						Certs     []string `json:"sha256_cert_fingerprints"`
					}
				}
				if decoder.Decode(&doc) != nil || len(doc) != 1 || !slices.Equal(doc[0].Relation, []string{"delegate_permission/common.handle_all_urls"}) {
					t.Fatal("invalid asset links")
				}
				item := doc[0].Target
				if item.Package != "com.schachengineers.workspace" || item.Namespace != "android_app" || len(item.Certs) != 2 || item.Certs[0] != fingerprint {
					t.Fatal("wrong Android scope")
				}
			}
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest("POST", path, nil))
			if rec.Code != 405 {
				t.Fatal("accepted a write")
			}
		}
	}
}
