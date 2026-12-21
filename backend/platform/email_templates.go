package platform

import (
	"bytes"
	_ "embed"
	"encoding/hex"
	"html/template"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/textproto"
	"net/url"
	"strings"
	"time"
)

//go:embed email_template.html
var emailTemplateSource string

var outboundEmailTemplate = template.Must(template.New("outbound email").Parse(emailTemplateSource))

const (
	invitationSubjectPrefix = "You're invited to join "
	invitationSubjectSuffix = " on Schach Workspace"
	invitationActionPrompt  = "Open this link to accept or decline:"
	resetEmailSubject       = "Reset your Schach Workspace password"
	resetActionPrompt       = "To choose a new password, open this link within 30 minutes:"
)

type emailPresentation struct {
	Category         string
	Title            string
	Preheader        string
	Before           [][]string
	After            [][]string
	VerificationCode string
	ActionURL        string
	ActionLabel      string
	ActionHint       string
}

func emailParagraphs(body string) [][]string {
	var result [][]string
	for _, paragraph := range strings.Split(strings.TrimSpace(body), "\n\n") {
		if paragraph = strings.TrimSpace(paragraph); paragraph != "" {
			result = append(result, strings.Split(paragraph, "\n"))
		}
	}
	return result
}

// Only the configured workspace's exact invitation/reset link can become an
// action button. Names and other authored text are never treated as HTML or
// URLs. A legacy or ambiguous body is still rendered in full as paragraphs.
func validEmailAction(link, base, route string) bool {
	u, err := url.Parse(base)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "http" && u.Scheme != "https") {
		return false
	}
	token, ok := strings.CutPrefix(link, strings.TrimRight(base, "/")+"/#/"+route+"?token=")
	if !ok || len(token) != 64 {
		return false
	}
	_, err = hex.DecodeString(token)
	return err == nil
}

// The outbox already stores the complete canonical plain-text message. Rendering
// at delivery time also upgrades pending rows without changing their encryption,
// lease, retry, expiry, or scrubbing format. The prompts delimit the action in
// the two transactional message formats; unknown formats retain all their copy.
func presentEmail(msg EmailMessage, publicBaseURL string) emailPresentation {
	body := strings.ReplaceAll(strings.ReplaceAll(msg.Body, "\r\n", "\n"), "\r", "\n")
	view := emailPresentation{
		Category: "Workspace notification",
		Title:    msg.Subject,
		Before:   emailParagraphs(body),
	}
	var prompt, route string
	switch {
	case msg.Subject == emailChangeSubject:
		view.Category = "Account security"
		view.Preheader = "Use your six-digit verification code within 15 minutes."
		parts := strings.Split(body, "\n\n")
		if len(parts) == 3 && parts[0] == emailChangePrompt && validEmailChangeCode(parts[1]) {
			view.Before = emailParagraphs(parts[0])
			view.VerificationCode = parts[1]
			view.After = emailParagraphs(parts[2])
		}
		return view
	case msg.Subject == resetEmailSubject:
		view.Category = "Account security"
		view.Title = "Reset your password"
		view.Preheader = "Choose a new password within 30 minutes."
		view.ActionLabel = "Reset password"
		view.ActionHint = "Your single-use link expires in 30 minutes."
		prompt, route = resetActionPrompt, "reset-password"
	case strings.HasPrefix(msg.Subject, invitationSubjectPrefix) && strings.HasSuffix(msg.Subject, invitationSubjectSuffix):
		view.Category = "Workspace invitation"
		view.Title = strings.TrimSuffix(msg.Subject, invitationSubjectSuffix)
		view.Preheader = "Review your invitation to join Schach Workspace."
		view.ActionLabel = "Review invitation"
		view.ActionHint = "Review the invitation and choose whether to join."
		prompt, route = invitationActionPrompt, "invitation"
	default:
		return view
	}
	parts := strings.Split(body, "\n\n"+prompt+"\n\n")
	if len(parts) != 2 {
		return view
	}
	link, after, _ := strings.Cut(parts[1], "\n\n")
	if !validEmailAction(link, publicBaseURL, route) {
		return view
	}
	view.Before = emailParagraphs(parts[0])
	view.After = emailParagraphs(after)
	view.ActionURL = link
	return view
}

func renderEmailHTML(msg EmailMessage, publicBaseURL string) (string, error) {
	var html bytes.Buffer
	err := outboundEmailTemplate.Execute(&html, presentEmail(msg, publicBaseURL))
	return html.String(), err
}

// Send text/plain first and text/html second so mail readers can choose their
// supported representation. Quoted-printable preserves UTF-8 over SMTP relays
// and wraps long URLs/lines. net/smtp's DATA writer owns SMTP dot-stuffing.
func renderEmail(from string, msg EmailMessage, publicBaseURL string) ([]byte, error) {
	html, err := renderEmailHTML(msg, publicBaseURL)
	if err != nil {
		return nil, err
	}
	clean := func(v string) string { return strings.NewReplacer("\r", " ", "\n", " ").Replace(v) }
	var b bytes.Buffer
	multi := multipart.NewWriter(&b)
	b.WriteString("From: " + clean(from) + "\r\n")
	b.WriteString("To: " + clean(msg.To) + "\r\n")
	b.WriteString("Subject: " + mime.QEncoding.Encode("utf-8", clean(msg.Subject)) + "\r\n")
	b.WriteString("Date: " + time.Now().UTC().Format(time.RFC1123Z) + "\r\n")
	b.WriteString("MIME-Version: 1.0\r\nContent-Type: " + mime.FormatMediaType("multipart/alternative", map[string]string{"boundary": multi.Boundary()}) + "\r\n\r\n")
	for _, part := range []struct{ mediaType, content string }{
		{"text/plain", msg.Body},
		{"text/html", html},
	} {
		writer, err := multi.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {part.mediaType + "; charset=utf-8"},
			"Content-Transfer-Encoding": {"quoted-printable"},
		})
		if err != nil {
			return nil, err
		}
		encoded := quotedprintable.NewWriter(writer)
		if _, err := encoded.Write([]byte(part.content)); err != nil {
			return nil, err
		}
		if err := encoded.Close(); err != nil {
			return nil, err
		}
	}
	if err := multi.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}
