package platform

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"mime"
	"net"
	"net/smtp"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

// EmailMessage is one plain-text email. Bodies may carry single-use links, so
// they are never logged by the SMTP sender.
type EmailMessage struct {
	To      string
	Subject string
	Body    string
}

// Mailer delivers one email. Implementations must be safe for concurrent use.
type Mailer interface {
	Send(ctx context.Context, m EmailMessage) error
}

// EmailOutbox is a durable queue of outgoing email. Bodies are sealed with the
// server encryption key when one is configured, scrubbed after delivery, and
// dropped unsent once they expire (reset links are useless after expiry).
type EmailOutbox struct {
	ID            string    `gorm:"primaryKey;size:80"`
	ToAddress     string    `gorm:"not null"`
	Subject       string    `gorm:"not null"`
	Body          []byte    `gorm:"not null"`
	Sealed        bool      `gorm:"not null"`
	Attempts      int       `gorm:"not null;default:0"`
	NextAttemptAt time.Time `gorm:"not null;index"`
	ExpiresAt     time.Time `gorm:"not null"`
	SentAt        *time.Time
	LastError     string `gorm:"not null;default:''"`
	CreatedAt     time.Time
	// LeaseToken marks the worker that claimed the row; next_attempt_at is
	// its lease. DeadLetteredAt is set when retries are exhausted.
	LeaseToken     string `gorm:"size:80;not null;default:''"`
	DeadLetteredAt *time.Time
}

func (EmailOutbox) TableName() string { return "email_outbox" }

const emailMaxAttempts = 8

// enqueueEmail stores an email inside the caller's transaction, so it is only
// sent if the business change that produced it commits.
func (s *Server) enqueueEmail(tx *gorm.DB, m EmailMessage, ttl time.Duration) error {
	now := time.Now().UTC()
	row := EmailOutbox{ID: newID("mail"), ToAddress: m.To, Subject: m.Subject, NextAttemptAt: now, ExpiresAt: now.Add(ttl), CreatedAt: now}
	body := []byte(m.Body)
	if len(s.opts.MFAEncryptionKey) == 32 {
		a, e := s.mfaCipher()
		if e != nil {
			return e
		}
		nonce := make([]byte, a.NonceSize())
		if _, e = rand.Read(nonce); e != nil {
			return e
		}
		body, row.Sealed = a.Seal(nonce, nonce, body, []byte("email:"+row.ID)), true
	}
	row.Body = body
	return tx.Create(&row).Error
}

func (s *Server) openEmailBody(row EmailOutbox) (string, error) {
	if !row.Sealed {
		return string(row.Body), nil
	}
	a, e := s.mfaCipher()
	if e != nil {
		return "", e
	}
	if len(row.Body) < a.NonceSize() {
		return "", errors.New("sealed email body is truncated")
	}
	plain, e := a.Open(nil, row.Body[:a.NonceSize()], row.Body[a.NonceSize():], []byte("email:"+row.ID))
	return string(plain), e
}

// RunEmailOutbox sends due email. Expired rows are scrubbed without sending;
// failures back off exponentially up to emailMaxAttempts.
func (s *Server) RunEmailOutbox(ctx context.Context, limit int) (int, error) {
	now := time.Now().UTC()
	db := s.db.WithContext(ctx)
	if e := db.Model(&EmailOutbox{}).Where("sent_at IS NULL AND expires_at <= ? AND length(body) > 0", now).Updates(map[string]any{"body": []byte{}, "last_error": "expired before delivery"}).Error; e != nil {
		return 0, e
	}
	if s.opts.Mailer == nil {
		return 0, nil
	}
	var rows []EmailOutbox
	if e := db.Where("sent_at IS NULL AND attempts < ? AND next_attempt_at <= ? AND expires_at > ?", emailMaxAttempts, now, now).Order("next_attempt_at, id").Limit(limit).Find(&rows).Error; e != nil {
		return 0, e
	}
	sent := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		body, e := s.openEmailBody(row)
		if e == nil {
			send, cancel := context.WithTimeout(ctx, 20*time.Second)
			e = s.opts.Mailer.Send(send, EmailMessage{To: row.ToAddress, Subject: row.Subject, Body: body})
			cancel()
		}
		if e != nil {
			attempts := row.Attempts + 1
			backoff := time.Duration(1<<min(attempts, 10)) * 15 * time.Second
			reason := e.Error()
			if len(reason) > 300 {
				reason = reason[:300]
			}
			if u := db.Model(&EmailOutbox{}).Where("id=? AND sent_at IS NULL", row.ID).Updates(map[string]any{"attempts": attempts, "next_attempt_at": time.Now().UTC().Add(backoff), "last_error": reason}).Error; u != nil {
				failures = append(failures, u)
			}
			slog.Warn("email delivery failed", "email", row.ID, "attempt", attempts)
			failures = append(failures, e)
			continue
		}
		at := time.Now().UTC()
		if e := db.Model(&EmailOutbox{}).Where("id=?", row.ID).Updates(map[string]any{"sent_at": at, "attempts": row.Attempts + 1, "body": []byte{}, "last_error": ""}).Error; e != nil {
			return sent, e
		}
		sent++
	}
	if len(failures) > 0 {
		return sent, errors.Join(failures...)
	}
	return sent, nil
}

// smtpMailer sends through an SMTP relay. TLS modes: "starttls" (default,
// port 587), "tls" (implicit TLS, port 465) or "none" (local relays only).
type smtpMailer struct {
	host, port, username, password, from, mode string
}

func (m smtpMailer) Send(ctx context.Context, msg EmailMessage) error {
	addr := net.JoinHostPort(m.host, m.port)
	dialer := &net.Dialer{Timeout: 15 * time.Second}
	var conn net.Conn
	var e error
	if m.mode == "tls" {
		conn, e = tls.DialWithDialer(dialer, "tcp", addr, &tls.Config{ServerName: m.host, MinVersion: tls.VersionTLS12})
	} else {
		conn, e = dialer.DialContext(ctx, "tcp", addr)
	}
	if e != nil {
		return fmt.Errorf("smtp connect: %w", e)
	}
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	c, e := smtp.NewClient(conn, m.host)
	if e != nil {
		conn.Close()
		return fmt.Errorf("smtp greeting: %w", e)
	}
	defer c.Close()
	if m.mode == "starttls" {
		if ok, _ := c.Extension("STARTTLS"); !ok {
			return errors.New("smtp server does not offer STARTTLS")
		}
		if e = c.StartTLS(&tls.Config{ServerName: m.host, MinVersion: tls.VersionTLS12}); e != nil {
			return fmt.Errorf("smtp starttls: %w", e)
		}
	}
	if m.username != "" {
		if e = c.Auth(smtp.PlainAuth("", m.username, m.password, m.host)); e != nil {
			return fmt.Errorf("smtp auth: %w", e)
		}
	}
	if e = c.Mail(envelopeAddress(m.from)); e != nil {
		return fmt.Errorf("smtp sender rejected: %w", e)
	}
	if e = c.Rcpt(msg.To); e != nil {
		return fmt.Errorf("smtp recipient rejected: %w", e)
	}
	w, e := c.Data()
	if e != nil {
		return e
	}
	if _, e = w.Write(renderEmail(m.from, msg)); e != nil {
		return e
	}
	if e = w.Close(); e != nil {
		return e
	}
	return c.Quit()
}

func envelopeAddress(from string) string {
	if i, j := strings.LastIndex(from, "<"), strings.LastIndex(from, ">"); i >= 0 && j > i {
		return strings.TrimSpace(from[i+1 : j])
	}
	return strings.TrimSpace(from)
}

func renderEmail(from string, msg EmailMessage) []byte {
	clean := func(v string) string { return strings.NewReplacer("\r", " ", "\n", " ").Replace(v) }
	var b strings.Builder
	b.WriteString("From: " + clean(from) + "\r\n")
	b.WriteString("To: " + clean(msg.To) + "\r\n")
	b.WriteString("Subject: " + mime.QEncoding.Encode("utf-8", clean(msg.Subject)) + "\r\n")
	b.WriteString("Date: " + time.Now().UTC().Format(time.RFC1123Z) + "\r\n")
	b.WriteString("MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n")
	for _, line := range strings.Split(strings.ReplaceAll(msg.Body, "\r\n", "\n"), "\n") {
		if strings.HasPrefix(line, ".") {
			line = "." + line
		}
		b.WriteString(line + "\r\n")
	}
	return []byte(b.String())
}

// logMailer is for local development only: it prints the email, including
// any link, to the server log so reset flows can be exercised without SMTP.
type logMailer struct{}

func (logMailer) Send(_ context.Context, m EmailMessage) error {
	slog.Info("development email (EMAIL_LOG_ONLY)", "to", m.To, "subject", m.Subject, "body", m.Body)
	return nil
}

// ConfigureEmail reads SMTP_* settings and PUBLIC_BASE_URL. Without SMTP_HOST,
// email is queued but not sent (EMAIL_LOG_ONLY=true prints it in development).
func ConfigureEmail(options *Options, production bool) error {
	if raw := strings.TrimSpace(os.Getenv("PUBLIC_BASE_URL")); raw != "" {
		u, e := url.Parse(raw)
		if e != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.RawQuery != "" || u.Fragment != "" {
			return invalid("PUBLIC_BASE_URL must be an absolute http(s) URL such as https://work.example.com")
		}
		if production && u.Scheme != "https" {
			return invalid("PUBLIC_BASE_URL must use https in production")
		}
		options.PublicBaseURL = strings.TrimRight(u.String(), "/")
	}
	host := strings.TrimSpace(os.Getenv("SMTP_HOST"))
	if host == "" {
		if strings.EqualFold(os.Getenv("EMAIL_LOG_ONLY"), "true") {
			if production {
				return invalid("EMAIL_LOG_ONLY is for development only; configure SMTP_HOST in production")
			}
			options.Mailer = logMailer{}
		}
		return nil
	}
	mode := strings.ToLower(strings.TrimSpace(os.Getenv("SMTP_TLS")))
	if mode == "" {
		mode = "starttls"
	}
	if mode != "starttls" && mode != "tls" && mode != "none" {
		return invalid("SMTP_TLS must be starttls, tls or none")
	}
	if production && mode == "none" {
		return invalid("SMTP_TLS=none is not allowed in production")
	}
	port := strings.TrimSpace(os.Getenv("SMTP_PORT"))
	if port == "" {
		port = map[string]string{"starttls": "587", "tls": "465", "none": "25"}[mode]
	}
	if n, e := strconv.Atoi(port); e != nil || n < 1 || n > 65535 {
		return invalid("SMTP_PORT must be a port number")
	}
	from := strings.TrimSpace(os.Getenv("SMTP_FROM"))
	if !validEmail(strings.ToLower(envelopeAddress(from))) {
		return invalid("SMTP_FROM must be a sender address such as \"Schach Workspace <no-reply@example.com>\"")
	}
	if options.PublicBaseURL == "" {
		return invalid("PUBLIC_BASE_URL is required when SMTP_HOST is set, so emailed links point at this workspace")
	}
	options.Mailer = smtpMailer{host: host, port: port, username: os.Getenv("SMTP_USERNAME"), password: os.Getenv("SMTP_PASSWORD"), from: from, mode: mode}
	return nil
}
