package platform

import (
	"bytes"
	"context"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/mail"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const previewMailBase = "https://work.example.test"

type receivedEmail struct {
	header mail.Header
	text   string
	html   string
}

func readRenderedEmail(t *testing.T, raw []byte) receivedEmail {
	t.Helper()
	msg, err := mail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	if msg.Header.Get("MIME-Version") != "1.0" {
		t.Fatal("missing MIME version")
	}
	mediaType, params, err := mime.ParseMediaType(msg.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/alternative" || params["boundary"] == "" {
		t.Fatal("invalid multipart email", err)
	}
	reader := multipart.NewReader(msg.Body, params["boundary"])
	var result receivedEmail
	result.header = msg.Header
	for _, variant := range []struct {
		kind string
		body *string
	}{{"text/plain", &result.text}, {"text/html", &result.html}} {
		part, err := reader.NextPart()
		if err != nil {
			t.Fatal(err)
		}
		kind, options, err := mime.ParseMediaType(part.Header.Get("Content-Type"))
		if err != nil || kind != variant.kind || options["charset"] != "utf-8" {
			t.Fatal("unexpected MIME part", kind, err)
		}
		body, err := io.ReadAll(part)
		if err != nil {
			t.Fatal(err)
		}
		*variant.body = string(body)
	}
	if _, err := reader.NextPart(); err != io.EOF {
		t.Fatal("unexpected MIME part after HTML", err)
	}
	return result
}

func TestRenderEmailBlocksHeaderInjectionAndPreservesPlainText(t *testing.T) {
	msg := EmailMessage{
		To:      "a@example.test\r\nBcc: evil@example.test",
		Subject: "Hi\nBcc: x",
		Body:    ".hidden\nこんにちは, Zoë & <script>alert(1)</script>\n",
	}
	raw, err := renderEmail("Schach <no-reply@example.test>", msg, previewMailBase)
	if err != nil {
		t.Fatal(err)
	}
	result := readRenderedEmail(t, raw)
	if result.header.Get("Bcc") != "" || result.header.Get("Subject") != "Hi Bcc: x" {
		t.Fatal("header injection")
	}
	if strings.ReplaceAll(result.text, "\r\n", "\n") != msg.Body {
		t.Fatal("plain text changed during MIME rendering")
	}
	if strings.Contains(result.html, "<script>") || !strings.Contains(result.html, "&lt;script&gt;alert(1)&lt;/script&gt;") || !strings.Contains(result.html, "こんにちは, Zoë &amp;") {
		t.Fatal("authored text was not escaped and preserved")
	}
}

func TestEmailTemplateOnlyCreatesVerifiedWorkspaceActions(t *testing.T) {
	link := previewMailBase + "/#/reset-password?token=" + strings.Repeat("ab", 32)
	canonical := "Hello Alex,\n\n" + resetActionPrompt + "\n\n" + link + "\n\nUse it once.\n"
	for _, tc := range []struct {
		name, body, base string
		action           bool
	}{
		{"canonical", canonical, previewMailBase, true},
		{"base with path", strings.ReplaceAll(canonical, previewMailBase, previewMailBase+"/work"), previewMailBase + "/work", true},
		{"legacy newlines", strings.ReplaceAll(canonical, "\n", "\r\n"), previewMailBase, true},
		{"different host", strings.ReplaceAll(canonical, previewMailBase, "https://other.example.test"), previewMailBase, false},
		{"incorrect route", strings.ReplaceAll(canonical, "/reset-password?", "/invitation?"), previewMailBase, false},
		{"extra query", strings.ReplaceAll(canonical, link, link+"&redirect=evil"), previewMailBase, false},
		{"malformed token", strings.ReplaceAll(canonical, link, link[:len(link)-1]+"g"), previewMailBase, false},
		{"ambiguous prompt", canonical + "\n\n" + resetActionPrompt + "\n\n" + link, previewMailBase, false},
		{"legacy plain copy", "Old queued message with no standard prompt.\n\n" + link, previewMailBase, false},
		{"no configured base", canonical, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			msg := EmailMessage{Subject: legacyResetEmailSubject, Body: tc.body}
			view := presentEmail(msg, tc.base)
			if (view.ActionURL != "") != tc.action {
				t.Fatal("incorrect action availability")
			}
			html, err := renderEmailHTML(msg, tc.base)
			if err != nil {
				t.Fatal(err)
			}
			if tc.action && strings.Count(html, `href="`+view.ActionURL+`"`) != 2 {
				t.Fatal("the button and fallback must share the original URL")
			}
			if !tc.action && (strings.Contains(html, "href=") || !strings.Contains(html, "token=")) {
				t.Fatal("legacy or invalid action content must remain visible as text")
			}
		})
	}
}

func TestLegacyQueuedEmailsUseRecoverableCompanyBranding(t *testing.T) {
	link := previewMailBase + "/#/reset-password?token=" + strings.Repeat("ab", 32)
	inviteLink := strings.Replace(link, "/reset-password?", "/invitation?", 1)
	for _, tc := range []struct {
		name, subject, body, workspace, wantSubject, action string
	}{
		{"invitation", "You're invited to join KaroTrip on Schach Workspace", "Hello,\n\nPriya invited you to join KaroTrip on Schach Workspace as Member.\n\n" + invitationActionPrompt + "\n\n" + inviteLink + "\n\nIf you already have a Schach Workspace account, sign in.", "KaroTrip Workspace", "You're invited to join KaroTrip Workspace", "Review invitation"},
		{"admin reset", legacyResetEmailSubject, "Hello,\n\nYour company administrator at KaroTrip requested that you choose a new password to sign in to Schach Workspace again.\n\n" + resetActionPrompt + "\n\n" + link + "\n\nUse it once.", "KaroTrip Workspace", "Reset your KaroTrip Workspace password", "Reset password"},
		{"global reset", legacyResetEmailSubject, "Hello,\n\nSomeone asked to reset the password for your Schach Workspace account.\n\n" + resetActionPrompt + "\n\n" + link + "\n\nUse it once.", "Workspace", "Reset your Workspace password", "Reset password"},
		{"verification", legacyEmailChangeSubject, legacyEmailChangePrompt + "\n\n012345\n\nThe code expires in 15 minutes.", "Workspace", "Verify your new Workspace email", ">012345</td>"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw, err := renderEmail("Schach Workspace <no-reply@example.test>", EmailMessage{To: "recipient@example.test", Subject: tc.subject, Body: tc.body}, previewMailBase)
			if err != nil {
				t.Fatal(err)
			}
			result := readRenderedEmail(t, raw)
			assertEmailBrand(t, result, tc.workspace, tc.wantSubject)
			if !strings.Contains(result.html, tc.action) {
				t.Fatal("legacy email lost its action or verification code")
			}
		})
	}
}

func TestEmailBrandingForSharedAccountsThroughSMTP(t *testing.T) {
	messages, failures := emailTestRelay(t)
	s, _ := resetServer(t, true)
	if err := ConfigureEmail(&s.opts, false); err != nil {
		t.Fatal(err)
	}
	s.opts.SelfServiceEmailChangeEnabled = true
	admin := login(t, s, "founder@example.com")
	schachID := firstCompany(t, s, admin)
	if err := s.db.Model(&Company{}).Where("id=?", schachID).Update("name", "Schach Engineers").Error; err != nil {
		t.Fatal(err)
	}
	karoID := financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "KaroTrip", "slug": "karotrip", "timezone": "UTC", "color": "#334155"}, admin)["id"].(string)
	flush := func() receivedEmail { return flushRenderedEmail(t, s, messages, failures) }
	requestCode := func(companyID, to string) {
		t.Helper()
		expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, map[string]any{"email": to, "currentPassword": strongPassword, "companyId": companyID}, admin, 202, "")
	}
	requestCode(karoID, "karo.updated@example.test")
	requestCode(schachID, "schach.updated@example.test")
	// A later rename must not change the company snapshot on a queued email,
	// and the second request cannot overwrite the first email's branding.
	if err := s.db.Model(&Company{}).Where("id=?", karoID).Update("name", "KaroTrip Renamed").Error; err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		email := flush()
		switch email.header.Get("To") {
		case "karo.updated@example.test":
			assertEmailBrand(t, email, "KaroTrip Workspace", "Verify your new KaroTrip Workspace email")
		case "schach.updated@example.test":
			assertEmailBrand(t, email, "Schach Engineers Workspace", "Verify your new Schach Engineers Workspace email")
		default:
			t.Fatal("unexpected verification recipient")
		}
	}
	// Public forgot-password requests for a shared identity cannot pick an
	// arbitrary company. Their response stays account-neutral.
	requestReset(t, s, "founder@example.com")
	assertEmailBrand(t, flush(), "Workspace", "Reset your Workspace password")
	// An older client that doesn't send a company ID has the same neutral
	// fallback for a shared account.
	requestCode("", "global.updated@example.test")
	assertEmailBrand(t, flush(), "Workspace", "Verify your new Workspace email")
	// A member cannot select another company's branding through the account
	// endpoint, even with their own correct password.
	addPerson(t, s, admin, schachID, "staff@example.test", "member")
	staff := login(t, s, "staff@example.test")
	expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, map[string]any{"email": "staff.updated@example.test", "currentPassword": strongPassword, "companyId": karoID}, staff, 403, "forbidden")
	if count, err := s.RunEmailOutbox(t.Context(), 1); err != nil || count != 0 {
		t.Fatal("unauthorized company generated email", count, err)
	}
	expectEmailChangeResponse(t, s, "POST", selfEmailRequestPath, map[string]any{"email": "staff.updated@example.test", "currentPassword": strongPassword}, staff, 202, "")
	assertEmailBrand(t, flush(), "Schach Engineers Workspace", "Verify your new Schach Engineers Workspace email")
}

// This loopback SMTP relay receives the actual DATA bytes, including SMTP's
// unstuffing. It never contacts a real provider or recipient.
func emailTestRelay(t *testing.T) (<-chan []byte, <-chan error) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	t.Setenv("SMTP_HOST", "127.0.0.1")
	t.Setenv("SMTP_PORT", strings.Split(listener.Addr().String(), ":")[1])
	t.Setenv("SMTP_USERNAME", "")
	t.Setenv("SMTP_PASSWORD", "")
	t.Setenv("SMTP_FROM", "Schach Workspace <no-reply@example.test>")
	t.Setenv("SMTP_TLS", "none")
	t.Setenv("PUBLIC_BASE_URL", previewMailBase)
	messages := make(chan []byte, 8)
	failures := make(chan error, 1)
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			_ = conn.SetDeadline(time.Now().Add(15 * time.Second))
			if err := acceptEmailData(conn, messages); err != nil {
				failures <- err
				return
			}
		}
	}()
	return messages, failures
}

func acceptEmailData(conn net.Conn, messages chan<- []byte) error {
	client := textproto.NewConn(conn)
	defer client.Close()
	if err := client.PrintfLine("220 local test relay"); err != nil {
		return err
	}
	for {
		line, err := client.ReadLine()
		if err != nil {
			return err
		}
		command, _, _ := strings.Cut(line, " ")
		switch command {
		case "EHLO", "HELO", "MAIL", "RCPT", "RSET":
			err = client.PrintfLine("250 OK")
		case "DATA":
			if err = client.PrintfLine("354 Send data"); err == nil {
				var raw []byte
				raw, err = client.ReadDotBytes()
				if err == nil {
					messages <- raw
					err = client.PrintfLine("250 Accepted")
				}
			}
		case "QUIT":
			return client.PrintfLine("221 Goodbye")
		default:
			err = client.PrintfLine("500 Unknown command")
		}
		if err != nil {
			return err
		}
	}
}

func assertEmailBrand(t *testing.T, result receivedEmail, workspace, subject string) {
	t.Helper()
	from, err := mail.ParseAddress(result.header.Get("From"))
	if err != nil || from.Name != workspace || from.Address != "no-reply@example.test" {
		t.Fatalf("wrong SMTP sender branding: %q (%v)", result.header.Get("From"), err)
	}
	decoded, err := new(mime.WordDecoder).DecodeHeader(result.header.Get("Subject"))
	if err != nil || decoded != subject {
		t.Fatalf("wrong email subject: %q, want %q (%v)", decoded, subject, err)
	}
	if !strings.Contains(result.html, ">"+workspace+"</td>") || !strings.Contains(result.html, "This automated email was sent by "+workspace+".") || !strings.Contains(result.text, workspace) {
		t.Fatal("workspace branding must appear in the HTML header, footer and plain-text email")
	}
	for _, wrong := range []string{"Schach Workspace", "Schach Engineers Workspace", "KaroTrip Workspace"} {
		if wrong != workspace && (strings.Contains(result.html, wrong) || strings.Contains(result.text, wrong) || strings.Contains(decoded, wrong)) {
			t.Fatalf("email contains another workspace's branding: %s", wrong)
		}
	}
}

func flushRenderedEmail(t *testing.T, s *Server, messages <-chan []byte, failures <-chan error) receivedEmail {
	t.Helper()
	if count, err := s.RunEmailOutbox(t.Context(), 1); err != nil || count != 1 {
		t.Fatal("email delivery failed", count, err)
	}
	select {
	case raw := <-messages:
		return readRenderedEmail(t, raw)
	case err := <-failures:
		t.Fatal(err)
	case <-time.After(5 * time.Second):
		t.Fatal("relay received no message")
	}
	return receivedEmail{}
}

func TestOutboundEmailTemplatesThroughSMTP(t *testing.T) {
	for _, company := range []string{"Schach Engineers", "KaroTrip"} {
		t.Run(company, func(t *testing.T) { testOutboundEmailTemplatesThroughSMTP(t, company) })
	}
}

func testOutboundEmailTemplatesThroughSMTP(t *testing.T, companyName string) {
	workspace := companyName + " Workspace"
	messages, failures := emailTestRelay(t)
	s, _ := resetServer(t, true)
	if err := ConfigureEmail(&s.opts, false); err != nil {
		t.Fatal(err)
	}
	admin := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, admin)
	root := "/api/companies/" + cid
	if err := s.db.Model(&Company{}).Where("id = ?", cid).Update("name", companyName).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.db.Model(&User{}).Where("email = ?", "founder@example.com").Update("name", "Priya Shah").Error; err != nil {
		t.Fatal(err)
	}
	flush := func() receivedEmail { return flushRenderedEmail(t, s, messages, failures) }
	verify := func(result receivedEmail, action, token string, required ...string) {
		t.Helper()
		if len(token) != 64 || !strings.Contains(result.html, action) || strings.Count(result.html, "?token="+token) != 3 || !strings.Contains(result.text, "?token="+token) {
			t.Fatal("plain, button, and fallback links must use the same token")
		}
		for _, value := range required {
			if !strings.Contains(result.text, value) || !strings.Contains(result.html, value) {
				t.Fatal("email omitted important content", value)
			}
		}
		if strings.Contains(result.html, "<img") || strings.Contains(result.html, "<script") {
			t.Fatal("outbound email depends on an image or script")
		}
	}
	preview := func(filename string, result receivedEmail, token string) {
		t.Helper()
		if dir := os.Getenv("SCHACH_EMAIL_PREVIEW_DIR"); dir != "" {
			dir = filepath.Join(dir, companyName)
			if err := os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			// The displayed link uses a fictional token, even in the isolated fixture.
			html := strings.ReplaceAll(result.html, token, strings.Repeat("0123456789abcdef", 4))
			if err := os.WriteFile(filepath.Join(dir, filename+".html"), []byte(html), 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
	requestReset(t, s, "founder@example.com")
	reset := flush()
	assertEmailBrand(t, reset, workspace, "Reset your "+workspace+" password")
	resetToken := resetLink.FindStringSubmatch(reset.text)
	if len(resetToken) != 2 {
		t.Fatal("missing reset token")
	}
	verify(reset, "Reset password", resetToken[1], "Hello Priya Shah", "within 30 minutes", "signs you out on every device", "authenticator")
	preview("password-reset", reset, resetToken[1])
	if st, _, _ := req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": resetToken[1], "password": "Replacement-password!2026"}, nil); st != 200 {
		t.Fatal("delivered reset could not be used", st)
	}
	// A password reset revokes the original admin session.
	st, _, response := req(t, s, "POST", "/api/auth/login", map[string]any{"email": "founder@example.com", "password": "Replacement-password!2026"}, nil)
	if st != 200 {
		t.Fatal("could not sign in with reset password", st)
	}
	admin = response.Result().Cookies()[0]
	st, invitation, _ := req(t, s, "POST", root+"/invitations", map[string]any{"email": "invitee@example.invalid", "role": "manager"}, admin)
	if st != 201 {
		t.Fatal("invitation request failed", st)
	}
	invited := flush()
	assertEmailBrand(t, invited, workspace, "You're invited to join "+workspace)
	invitedToken := invitationLinkPattern.FindStringSubmatch(invited.text)
	if len(invitedToken) != 2 {
		t.Fatal("missing invitation token")
	}
	verify(invited, "Review invitation", invitedToken[1], "Priya Shah", workspace, "Manager", "expires on")
	preview("workspace-invitation", invited, invitedToken[1])
	invitationID := invitation["invitation"].(map[string]any)["id"].(string)
	if st, _, _ := req(t, s, "POST", root+"/invitations/"+invitationID+"/resend", map[string]any{}, admin); st != 200 {
		t.Fatal("resend failed", st)
	}
	resent := flush()
	assertEmailBrand(t, resent, workspace, "You're invited to join "+workspace)
	resentToken := invitationLinkPattern.FindStringSubmatch(resent.text)
	if len(resentToken) != 2 || invitedToken[1] == resentToken[1] {
		t.Fatal("resend did not replace token")
	}
	verify(resent, "Review invitation", resentToken[1], "Manager", "expires on")
	// The staff workbook exercises the same invitation template with employee details.
	s.opts.PeopleBulkImportEnabled = true
	workbook := staffWorkbook(t, []string{"ID", "Name", "Department", "Designation", "Email"}, []string{"EMP-0248", "Asha Rao", "Engineering", "Design Engineer", "asha@example.invalid"})
	files := map[string]any{"staffWorkbook": workbook}
	imported := financeOK(t, s, "POST", root+"/people/import/preview", files, admin)
	files["previewKey"], files["retryKey"] = imported["previewKey"], "email-template-staff"
	financeOK(t, s, "POST", root+"/people/import/apply", files, admin)
	staff := flush()
	assertEmailBrand(t, staff, workspace, "You're invited to join "+workspace)
	staffToken := invitationLinkPattern.FindStringSubmatch(staff.text)
	if len(staffToken) != 2 {
		t.Fatal("missing staff invitation token")
	}
	verify(staff, "Review invitation", staffToken[1], "Hello Asha Rao", "EMP-0248", workspace, "expires on")
	preview("staff-onboarding", staff, staffToken[1])
	if st, _, _ := req(t, s, "POST", "/api/invitations/join", map[string]any{"token": staffToken[1], "password": strongPassword}, nil); st != 201 {
		t.Fatal("staff invitation link failed", st)
	}
	var staffUser User
	if err := s.db.Where("email = ?", "asha@example.invalid").First(&staffUser).Error; err != nil {
		t.Fatal(err)
	}
	if st, _, _ := req(t, s, "POST", root+"/people/"+staffUser.ID+"/password-reset", map[string]any{}, admin); st != 202 {
		t.Fatal("admin reset request failed", st)
	}
	adminReset := flush()
	assertEmailBrand(t, adminReset, workspace, "Reset your "+workspace+" password")
	adminToken := resetLink.FindStringSubmatch(adminReset.text)
	if len(adminToken) != 2 {
		t.Fatal("missing admin reset token")
	}
	verify(adminReset, "Reset password", adminToken[1], "Hello Asha Rao", "company administrator at "+companyName, "EMP-0248", "authenticator")
	preview("administrator-reset", adminReset, adminToken[1])
	// Deliver the actual six-digit email-change code through SMTP and redeem
	// the same digits, including any leading zero, through the normal endpoint.
	s.opts.SelfServiceEmailChangeEnabled = true
	staffSession := login(t, s, "EMP-0248")
	const updatedAddress = "asha.updated@example.invalid"
	if st, _, _ := req(t, s, "POST", selfEmailRequestPath, map[string]any{"email": updatedAddress, "currentPassword": strongPassword}, staffSession); st != 202 {
		t.Fatal("email verification request failed", st)
	}
	otp := flush()
	assertEmailBrand(t, otp, workspace, "Verify your new "+workspace+" email")
	code := verificationCodeLine.FindStringSubmatch(strings.ReplaceAll(otp.text, "\r\n", "\n"))
	if len(code) != 2 || otp.header.Get("To") != updatedAddress || !strings.Contains(otp.html, ">"+code[1]+"</td>") || !strings.Contains(otp.html, "15 minutes") {
		t.Fatal("SMTP email must contain the same six-digit code in plain text and HTML, addressed to the new email")
	}
	if dir := os.Getenv("SCHACH_EMAIL_PREVIEW_DIR"); dir != "" {
		dir = filepath.Join(dir, companyName)
		html := strings.ReplaceAll(otp.html, code[1], "012345")
		if err := os.WriteFile(filepath.Join(dir, "email-verification.html"), []byte(html), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if st, body, _ := req(t, s, "POST", selfEmailConfirmPath, map[string]any{"code": code[1]}, staffSession); st != 200 || body["email"] != updatedAddress {
		t.Fatal("SMTP-delivered OTP could not update the email", st, body)
	}
	// Check the generic message path and actual SMTP dot handling as well.
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	if err := s.opts.Mailer.Send(ctx, EmailMessage{To: "fixture@example.invalid", Subject: "Workspace notice", Body: ".first line\nsecond line"}); err != nil {
		t.Fatal(err)
	}
	select {
	case raw := <-messages:
		generic := readRenderedEmail(t, raw)
		if strings.ReplaceAll(generic.text, "\r\n", "\n") != ".first line\nsecond line" || !strings.Contains(generic.html, "Workspace notification") {
			t.Fatal("SMTP changed the leading dot or generic template failed")
		}
	case err := <-failures:
		t.Fatal(err)
	case <-time.After(5 * time.Second):
		t.Fatal("generic SMTP email was not received")
	}
	var unscrubbed int64
	if err := s.db.Model(&EmailOutbox{}).Where("sent_at IS NOT NULL AND length(body) > 0").Count(&unscrubbed).Error; err != nil || unscrubbed != 0 {
		t.Fatal("delivered outbox bodies were not scrubbed", err)
	}
}
