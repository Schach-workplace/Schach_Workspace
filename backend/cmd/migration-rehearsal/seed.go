package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"gorm.io/gorm"
	"schach.local/workspace/backend/platform"
)

// Scale sizes the synthetic dataset.
type Scale struct {
	Companies       int `json:"companies"`
	UsersPerCompany int `json:"usersPerCompany"`
	Messages        int `json:"messagesPerConversation"`
	MediaPerCompany int `json:"mediaPerCompany"`
}

// SeedReport says what the seed wrote.
type SeedReport struct {
	Demo     bool                           `json:"demoSeed"`
	Fixtures platform.ConnectFixtureSummary `json:"fixtures"`
	Media    int                            `json:"mediaObjects"`
	MediaIDs map[string][]string            `json:"-"`
}

func fixtureCompany(c int) string { return fmt.Sprintf("fxco_%02d", c) }
func fixtureOwner(c int) string   { return fmt.Sprintf("fxusr_%02d_001", c) }
func fixtureOwnerEmail(c int) string {
	return fmt.Sprintf("c%02d-owner@%s", c, platform.ConnectFixtureEmailDomain)
}
func fixtureGroup(c int) string { return fmt.Sprintf("fxcon_%02d_group", c) }
func fixtureOptions(scale Scale, companies int, password string) platform.ConnectFixtureOptions {
	return platform.ConnectFixtureOptions{Companies: companies, UsersPerCompany: scale.UsersPerCompany, MessagesPerConversation: scale.Messages, Environment: "test", AllowExistingData: true, Password: password}
}

func newMediaID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return "med_" + hex.EncodeToString(b)
}

// putMedia stores bytes and writes the clean communication_media row that
// owns them, through explicit columns so later migrations' defaults apply.
func putMedia(ctx context.Context, db *gorm.DB, store platform.MediaStore, company int, n int, state string) (string, error) {
	id := newMediaID()
	body := bytes.Repeat([]byte(fmt.Sprintf("synthetic rehearsal media company %02d object %03d\n", company, n)), 8+n)
	sum := sha256.Sum256(body)
	if e := store.Put(ctx, id, bytes.NewReader(body)); e != nil {
		return "", e
	}
	now := time.Now().UTC()
	e := db.WithContext(ctx).Exec(`INSERT INTO communication_media(id, company_id, conversation_id, user_id, history_sequence, file_name, size, sha256, mime_type, state, created_at, expires_at)
VALUES (?,?,?,?,1,?,?,?,'text/plain',?,?,?)`, id, fixtureCompany(company), fixtureGroup(company), fixtureOwner(company),
		fmt.Sprintf("rehearsal-%02d-%03d.txt", company, n), len(body), hex.EncodeToString(sum[:]), state,
		now.Format(time.RFC3339Nano), now.Add(365*24*time.Hour).Format(time.RFC3339Nano)).Error
	return id, e
}

// seed loads the fictional demo seed, the multi-company Connect fixtures and
// media objects with their rows. One media row of company 1 is marked
// unavailable while its bytes are intact: the down of migration 69 rewrites
// that state, so the rehearsal measures a real lossy down.
func seed(ctx context.Context, db *gorm.DB, store platform.MediaStore, scale Scale, password string) (SeedReport, error) {
	report := SeedReport{MediaIDs: map[string][]string{}}
	if e := platform.SeedDemo(db); e != nil {
		return report, fmt.Errorf("demo seed: %w", e)
	}
	report.Demo = true
	summary, e := platform.GenerateConnectFixtures(db, fixtureOptions(scale, scale.Companies, password))
	if e != nil {
		return report, fmt.Errorf("connect fixtures: %w", e)
	}
	report.Fixtures = summary
	for c := 1; c <= scale.Companies; c++ {
		for n := 1; n <= scale.MediaPerCompany; n++ {
			state := "clean"
			if c == 1 && n == scale.MediaPerCompany && columnAllows(db, "communication_media", "unavailable") {
				state = "unavailable"
			}
			id, e := putMedia(ctx, db, store, c, n, state)
			if e != nil {
				return report, fmt.Errorf("media: %w", e)
			}
			report.MediaIDs[fixtureCompany(c)] = append(report.MediaIDs[fixtureCompany(c)], id)
			report.Media++
		}
	}
	return report, nil
}

// columnAllows reports whether the table's CHECK constraints mention value.
func columnAllows(db *gorm.DB, table, value string) bool {
	var n int64
	db.Raw(`SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
WHERE t.relnamespace=current_schema()::regnamespace AND t.relname=? AND c.contype='c' AND pg_get_constraintdef(c.oid) LIKE ?`, table, "%'"+value+"'%").Scan(&n)
	return n > 0
}

// copyTree copies a media root, keeping modification times (the reconcile
// safe age reads them), and returns the files and bytes copied.
func copyTree(from, to string) (files int, size int64, e error) {
	e = filepath.WalkDir(from, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(from, path)
		if err != nil {
			return err
		}
		target := filepath.Join(to, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		in, err := os.Open(path)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			return err
		}
		n, err := io.Copy(out, in)
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return err
		}
		files++
		size += n
		return os.Chtimes(target, info.ModTime(), info.ModTime())
	})
	return files, size, e
}
