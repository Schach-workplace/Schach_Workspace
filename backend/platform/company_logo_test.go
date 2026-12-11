package platform

import (
	"bytes"
	"image"
	"image/jpeg"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
)

func putLogo(t *testing.T, s *Server, path string, imageBytes []byte, cookie *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	file, err := form.CreateFormFile("file", "logo.png")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = file.Write(imageBytes); err != nil {
		t.Fatal(err)
	}
	if err = form.Close(); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodPut, path, &body)
	r.Header.Set("Content-Type", form.FormDataContentType())
	r.AddCookie(cookie)
	response := httptest.NewRecorder()
	s.ServeHTTP(response, r)
	return response
}

func TestCompanyLogoValidatesFilesAndFencesCompanyAccess(t *testing.T) {
	s, _ := testServer(t)
	founder := login(t, s, "founder@example.com")
	company := firstCompany(t, s, founder)
	path := "/api/companies/" + company + "/logo"
	addPerson(t, s, founder, company, "viewer@example.com", "viewer")
	viewer := login(t, s, "viewer@example.com")
	status, other, response := req(t, s, "POST", "/api/companies", map[string]any{"name": "Other", "slug": "other"}, founder)
	if status != 200 {
		t.Fatal(response.Body.String())
	}
	addPerson(t, s, founder, other["id"].(string), "other@example.com", "member")
	outsider := login(t, s, "other@example.com")

	pixels := image.NewRGBA(image.Rect(0, 0, 3, 2))
	var raster bytes.Buffer
	if err := png.Encode(&raster, pixels); err != nil {
		t.Fatal(err)
	}
	marker := []byte("<html>trailing data</html>")
	withTrailingData := append(bytes.Clone(raster.Bytes()), marker...)
	if w := putLogo(t, s, path, withTrailingData, founder); w.Code != 200 {
		t.Fatalf("upload: %d %s", w.Code, w.Body)
	}
	_, workspace, _ := req(t, s, "GET", "/api/companies/"+company+"/bootstrap", nil, viewer)
	firstID, _ := workspace["company"].(map[string]any)["logoId"].(string)
	if firstID == "" {
		t.Fatal("company has no logo identifier after upload")
	}
	status, _, response = req(t, s, "GET", path, nil, viewer)
	if status != 200 || response.Header().Get("Content-Type") != "image/png" || bytes.Contains(response.Body.Bytes(), marker) {
		t.Fatalf("expected a PNG containing just raster data, got HTTP %d", status)
	}
	if info, err := png.DecodeConfig(response.Body); err != nil || info.Width != 3 || info.Height != 2 {
		t.Fatalf("stored image dimensions: %+v, %v", info, err)
	}
	for _, check := range []struct {
		name   string
		method string
		cookie *http.Cookie
		want   int
	}{
		{"anonymous read", "GET", nil, 401},
		{"foreign read", "GET", outsider, 403},
		{"viewer removal", "DELETE", viewer, 403},
	} {
		if got, _, _ := req(t, s, check.method, path, nil, check.cookie); got != check.want {
			t.Errorf("%s: got %d, want %d", check.name, got, check.want)
		}
	}
	if w := putLogo(t, s, path, raster.Bytes(), viewer); w.Code != 403 {
		t.Fatalf("viewer upload: %d", w.Code)
	}
	if w := putLogo(t, s, path, []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`), founder); w.Code != 422 {
		t.Fatalf("invalid logo: %d", w.Code)
	}
	if w := putLogo(t, s, path, make([]byte, companyLogoMaxBytes+1), founder); w.Code != 413 {
		t.Fatalf("oversized logo: %d", w.Code)
	}
	_, workspace, _ = req(t, s, "GET", "/api/companies/"+company+"/bootstrap", nil, viewer)
	if workspace["company"].(map[string]any)["logoId"] != firstID {
		t.Fatal("a rejected upload changed the saved logo")
	}

	raster.Reset()
	if err := jpeg.Encode(&raster, pixels, nil); err != nil {
		t.Fatal(err)
	}
	if w := putLogo(t, s, path, raster.Bytes(), founder); w.Code != 200 {
		t.Fatalf("replace logo: %d %s", w.Code, w.Body)
	}
	_, workspace, _ = req(t, s, "GET", "/api/companies/"+company+"/bootstrap", nil, viewer)
	if id, _ := workspace["company"].(map[string]any)["logoId"].(string); id == "" || id == firstID {
		t.Fatal("replacement did not change the logo identifier")
	}
	if status, _, w := req(t, s, "GET", path, nil, viewer); status != 200 || w.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("expected replacement JPEG, got HTTP %d", status)
	}
	if status, _, _ := req(t, s, "DELETE", path, nil, founder); status != 200 {
		t.Fatalf("remove logo: %d", status)
	}
	if status, _, _ := req(t, s, "GET", path, nil, viewer); status != 404 {
		t.Fatalf("removed logo still readable: %d", status)
	}
}
