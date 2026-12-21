package platform

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/smtp"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// EmailMessage contains the canonical plain-text content. The SMTP sender also
// renders an HTML alternative. Bodies may carry single-use links and are never
// logged by the SMTP sender.
type EmailMessage struct {
	To          string
	Subject     string
	Body        string
	CompanyName string
	Kind        string
}

// Mailer delivers one email. Implementations must be safe for concurrent use.
type Mailer interface {
	Send(ctx context.Context, m EmailMessage) error
}

// EmailOutbox is a durable queue of outgoing email. Bodies are sealed with the
// server encryption key when one is configured, scrubbed after delivery, and
// dropped unsent once they expire (reset links are useless after expiry).
type EmailOutbox struct {
	ID        string `gorm:"primaryKey;size:80"`
	ToAddress string `gorm:"not null"`
	Subject   string `gorm:"not null"`
	// Snapshot the initiating company's name and template at queue time, so
	// delivery retries cannot pick up another company's branding.
	CompanyName   string    `gorm:"not null;default:''"`
	Kind          string    `gorm:"not null;default:''"`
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

// Account operations are global. A signed-in client can name its current
// company, verified against active memberships. Without that context, only
// a sole active membership identifies a company unambiguously.
func (s *Server) accountEmailCompany(tx *gorm.DB, user User, companyID string) (string, error) {
	session, err := s.sessionFor(tx, user)
	if err != nil {
		return "", err
	}
	if companyID != "" {
		for _, company := range session.Companies {
			if company.ID == companyID {
				return company.Name, nil
			}
		}
		return "", denied()
	}
	if len(session.Companies) == 1 {
		return session.Companies[0].Name, nil
	}
	return "", nil
}

// enqueueEmail stores an email inside the caller's transaction, so it is only
// sent if the business change that produced it commits.
func (s *Server) enqueueEmail(tx *gorm.DB, m EmailMessage, ttl time.Duration) error {
	now := time.Now().UTC()
	row := EmailOutbox{ID: newID("mail"), ToAddress: m.To, Subject: m.Subject, CompanyName: m.CompanyName, Kind: m.Kind, NextAttemptAt: now, ExpiresAt: now.Add(ttl), CreatedAt: now}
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

// emailClaimLease outlasts one bounded send; next_attempt_at is the lease.
const emailClaimLease = 2 * time.Minute

// RunEmailOutbox sends due email. Expired rows are scrubbed without sending.
//
// T014: due rows are claimed with a lease token (next_attempt_at moves to the
// lease end in the claim), so concurrent workers never send the same row. Each
// send has its own deadline; failures back off exponentially with jitter and
// the row is dead-lettered at emailMaxAttempts. The attempt is counted when the
// row is claimed. On shutdown unprocessed claims are released. A worker that dies after the relay accepted a message resends
// it after the lease: email delivery is at-least-once.
func (s *Server) RunEmailOutbox(ctx context.Context, limit int) (int, error) {
	now := time.Now().UTC()
	db := s.db.WithContext(ctx)
	if e := db.Model(&EmailOutbox{}).Where("sent_at IS NULL AND expires_at <= ? AND length(body) > 0", now).Updates(map[string]any{"body": []byte{}, "last_error": "expired before delivery"}).Error; e != nil {
		return 0, e
	}
	if s.opts.Mailer == nil {
		return 0, nil
	}
	if limit < 1 || limit > 100 {
		limit = 20
	}
	// A row whose final counted attempt never finished (worker crash after the
	// claim) is dead-lettered once its lease has expired.
	if e := db.Model(&EmailOutbox{}).Where("sent_at IS NULL AND dead_lettered_at IS NULL AND attempts >= ? AND next_attempt_at <= ? AND expires_at > ?", emailMaxAttempts, now, now).Updates(map[string]any{"dead_lettered_at": now, "lease_token": ""}); e.Error != nil {
		return 0, e.Error
	} else if e.RowsAffected > 0 {
		slog.Warn("email delivery dead-lettered after an unfinished final attempt", "count", e.RowsAffected)
	}
	var rows []EmailOutbox
	token := newID("lease")
	if e := db.Transaction(func(tx *gorm.DB) error {
		q := tx.Where("sent_at IS NULL AND dead_lettered_at IS NULL AND attempts < ? AND next_attempt_at <= ? AND expires_at > ?", emailMaxAttempts, now, now).Order("next_attempt_at, id").Limit(limit)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Find(&rows).Error; e != nil {
			return e
		}
		if len(rows) == 0 {
			return nil
		}
		ids := make([]string, 0, len(rows))
		for _, row := range rows {
			ids = append(ids, row.ID)
		}
		// The due predicate is repeated so a row another worker claimed in the
		// meantime is not claimed twice.
		// The attempt is counted at claim time, so a worker that crashes
		// mid-send still moves the row toward the dead-letter state.
		claim := tx.Model(&EmailOutbox{}).Where("id IN ? AND sent_at IS NULL AND next_attempt_at <= ?", ids, now).Updates(map[string]any{"lease_token": token, "next_attempt_at": now.Add(emailClaimLease), "attempts": gorm.Expr("attempts+1")})
		if claim.Error != nil {
			return claim.Error
		}
		if int(claim.RowsAffected) != len(rows) {
			if e := tx.Where("id IN ? AND lease_token = ?", ids, token).Find(&rows).Error; e != nil {
				return e
			}
			for i := range rows {
				rows[i].Attempts-- // the pre-claim count, as for the rows read above
			}
		}
		return nil
	}); e != nil {
		return 0, e
	}
	sent := 0
	var failures []error
	for i, row := range rows {
		if ctx.Err() != nil {
			s.releaseEmailClaims(ctx, rows[i:], token)
			break
		}
		body, e := s.openEmailBody(row)
		if e == nil {
			send, cancel := context.WithTimeout(ctx, 20*time.Second)
			e = s.opts.Mailer.Send(send, prepareEmail(EmailMessage{To: row.ToAddress, Subject: row.Subject, Body: body, CompanyName: row.CompanyName, Kind: row.Kind}))
			cancel()
		}
		if e != nil && ctx.Err() != nil {
			s.releaseEmailClaims(ctx, rows[i:], token)
			break
		}
		finish, cancel := workerFinishContext(ctx)
		update := s.db.WithContext(finish).Model(&EmailOutbox{}).Where("id=? AND sent_at IS NULL AND lease_token=?", row.ID, token)
		if e != nil {
			attempts := row.Attempts + 1
			reason := e.Error()
			if len(reason) > 300 {
				reason = reason[:300]
			}
			updates := map[string]any{"attempts": attempts, "lease_token": "", "last_error": reason}
			if attempts >= emailMaxAttempts {
				updates["dead_lettered_at"] = time.Now().UTC()
				slog.Warn("email delivery dead-lettered", "email", row.ID, "attempt", attempts)
			} else {
				updates["next_attempt_at"] = time.Now().UTC().Add(workerRetryDelay(attempts+1, 15*time.Second, 1<<10*15*time.Second))
			}
			if u := update.Updates(updates).Error; u != nil {
				failures = append(failures, u)
			}
			cancel()
			slog.Warn("email delivery failed", "email", row.ID, "attempt", attempts)
			failures = append(failures, e)
			continue
		}
		e = update.Updates(map[string]any{"sent_at": time.Now().UTC(), "attempts": row.Attempts + 1, "body": []byte{}, "last_error": "", "lease_token": ""}).Error
		cancel()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		sent++
	}
	return sent, errors.Join(failures...)
}

// releaseEmailClaims hands unprocessed claims back on shutdown.
func (s *Server) releaseEmailClaims(ctx context.Context, rows []EmailOutbox, token string) {
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	_ = s.db.WithContext(finish).Model(&EmailOutbox{}).Where("id IN ? AND sent_at IS NULL AND lease_token=?", ids, token).Updates(map[string]any{"lease_token": "", "next_attempt_at": time.Now().UTC(), "attempts": gorm.Expr("CASE WHEN attempts > 0 THEN attempts-1 ELSE 0 END")}).Error
}

// smtpMailer sends through an SMTP relay. TLS modes: "starttls" (default,
// port 587), "tls" (implicit TLS, port 465) or "none" (local relays only).
type smtpMailer struct {
	host, port, username, password, from, mode string
	publicBaseURL                              string
}

func (m smtpMailer) Send(ctx context.Context, msg EmailMessage) error {
	message, e := renderEmail(m.from, msg, m.publicBaseURL)
	if e != nil {
		return fmt.Errorf("render email: %w", e)
	}
	addr := net.JoinHostPort(m.host, m.port)
	dialer := &net.Dialer{Timeout: 15 * time.Second}
	var conn net.Conn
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
	if _, e = w.Write(message); e != nil {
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
		return invalid("SMTP_FROM must be a sender address such as \"Workspace <no-reply@example.com>\"")
	}
	if options.PublicBaseURL == "" {
		return invalid("PUBLIC_BASE_URL is required when SMTP_HOST is set, so emailed links point at this workspace")
	}
	options.Mailer = smtpMailer{host: host, port: port, username: os.Getenv("SMTP_USERNAME"), password: os.Getenv("SMTP_PASSWORD"), from: from, mode: mode, publicBaseURL: options.PublicBaseURL}
	return nil
}
