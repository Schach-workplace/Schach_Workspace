package platform

import (
	"bytes"
	_ "embed"
	"encoding/hex"
	"html/template"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"net/textproto"
	"net/url"
	"strings"
	"time"
)

//go:embed email_template.html
var emailTemplateSource string

var outboundEmailTemplate = template.Must(template.New("outbound email").Parse(emailTemplateSource))

const (
	emailKindInvitation      = "invitation"
	emailKindPasswordReset   = "password_reset"
	emailKindVerification    = "email_verification"
	invitationSubjectPrefix  = "You're invited to join "
	legacyInvitationSuffix   = " on Schach Workspace"
	invitationActionPrompt   = "Open this link to accept or decline:"
	legacyResetEmailSubject  = "Reset your Schach Workspace password"
	legacyEmailChangeSubject = "Verify your new Schach Workspace email"
	legacyEmailChangePrompt  = "Enter this six-digit verification code in Settings → My account to change your Schach Workspace email:"
	resetActionPrompt        = "To choose a new password, open this link within 30 minutes:"
)

func workspaceEmailName(companyName string) string {
	name := strings.Join(strings.Fields(companyName), " ")
	if name == "" {
		return "Workspace"
	}
	if strings.EqualFold(name, "Workspace") || strings.HasSuffix(strings.ToLower(name), " workspace") {
		return name
	}
	return name + " Workspace"
}

func emailSubject(kind, workspace string) string {
	switch kind {
	case emailKindInvitation:
		return invitationSubjectPrefix + workspace
	case emailKindPasswordReset:
		return "Reset your " + workspace + " password"
	case emailKindVerification:
		return "Verify your new " + workspace + " email"
	}
	return ""
}

func emailChangePrompt(workspace string) string {
	return "Enter this six-digit verification code in Settings → My account to change your " + workspace + " email:"
}

// Old queued emails have no company or template metadata. Recover the
// company only from the canonical invitation subject or admin reset intro.
// An account-wide message with no recoverable context uses neutral branding.
// Replace only the previous template's own wording; preserve authored text,
// links, verification codes and other message content.
func prepareEmail(msg EmailMessage) EmailMessage {
	if msg.Kind != "" {
		return msg
	}
	switch {
	case msg.Subject == legacyEmailChangeSubject:
		msg.Kind = emailKindVerification
		msg.Body = strings.Replace(msg.Body, legacyEmailChangePrompt, emailChangePrompt(workspaceEmailName(msg.CompanyName)), 1)
	case msg.Subject == legacyResetEmailSubject:
		msg.Kind = emailKindPasswordReset
		if msg.CompanyName == "" {
			body := strings.ReplaceAll(msg.Body, "\r\n", "\n")
			parts := strings.SplitN(body, "\n\n", 3)
			if len(parts) > 1 {
				if intro, ok := strings.CutPrefix(parts[1], "Your company administrator at "); ok {
					if name, _, ok := strings.Cut(intro, " requested that you choose a new password to sign in to Schach Workspace again."); ok {
						msg.CompanyName = name
					}
				}
			}
		}
		workspace := workspaceEmailName(msg.CompanyName)
		msg.Body = strings.Replace(msg.Body, "Someone asked to reset the password for your Schach Workspace account.", "Someone asked to reset the password for your "+workspace+" account.", 1)
		msg.Body = strings.Replace(msg.Body, " requested that you choose a new password to sign in to Schach Workspace again.", " requested that you choose a new password to sign in to "+workspace+" again.", 1)
	case strings.HasPrefix(msg.Subject, invitationSubjectPrefix) && strings.HasSuffix(msg.Subject, legacyInvitationSuffix):
		msg.Kind = emailKindInvitation
		name := strings.TrimSuffix(strings.TrimPrefix(msg.Subject, invitationSubjectPrefix), legacyInvitationSuffix)
		if msg.CompanyName == "" {
			msg.CompanyName = name
		}
		msg.Body = strings.Replace(msg.Body, " invited you to join "+name+legacyInvitationSuffix+" as ", " invited you to join "+workspaceEmailName(msg.CompanyName)+" as ", 1)
		msg.Body = strings.Replace(msg.Body, "If you already have a Schach Workspace account,", "If you already have an account,", 1)
	default:
		return msg
	}
	msg.Subject = emailSubject(msg.Kind, workspaceEmailName(msg.CompanyName))
	return msg
}

type emailPresentation struct {
	WorkspaceName    string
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
	msg = prepareEmail(msg)
	workspace := workspaceEmailName(msg.CompanyName)
	body := strings.ReplaceAll(strings.ReplaceAll(msg.Body, "\r\n", "\n"), "\r", "\n")
	view := emailPresentation{
		WorkspaceName: workspace,
		Category:      "Workspace notification",
		Title:         msg.Subject,
		Before:        emailParagraphs(body),
	}
	var prompt, route string
	switch msg.Kind {
	case emailKindVerification:
		view.Category = "Account security"
		view.Preheader = "Use your six-digit verification code within 15 minutes."
		parts := strings.Split(body, "\n\n")
		if len(parts) == 3 && parts[0] == emailChangePrompt(workspace) && validEmailChangeCode(parts[1]) {
			view.Before = emailParagraphs(parts[0])
			view.VerificationCode = parts[1]
			view.After = emailParagraphs(parts[2])
		}
		return view
	case emailKindPasswordReset:
		view.Category = "Account security"
		view.Preheader = "Choose a new password within 30 minutes."
		view.ActionLabel = "Reset password"
		view.ActionHint = "Your single-use link expires in 30 minutes."
		prompt, route = resetActionPrompt, "reset-password"
	case emailKindInvitation:
		view.Category = "Workspace invitation"
		view.Preheader = "Review your invitation to join " + workspace + "."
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
	msg = prepareEmail(msg)
	html, err := renderEmailHTML(msg, publicBaseURL)
	if err != nil {
		return nil, err
	}
	clean := func(v string) string { return strings.NewReplacer("\r", " ", "\n", " ").Replace(v) }
	var b bytes.Buffer
	multi := multipart.NewWriter(&b)
	// Keep the configured SMTP mailbox but name the initiating company in
	// the recipient's mail client. Address.String encodes non-ASCII names.
	sender := mail.Address{Name: workspaceEmailName(msg.CompanyName), Address: envelopeAddress(clean(from))}
	b.WriteString("From: " + sender.String() + "\r\n")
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
