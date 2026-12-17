// Package migrations owns the standalone, checksummed PostgreSQL upgrade path.
package migrations

import (
	"context"
	"crypto/sha256"
	"embed"
	"fmt"
	"gorm.io/gorm"
	"io/fs"
	"sort"
	"strconv"
	"strings"
)

// scripts holds every numbered file, up and down. Apply reads only the up
// files; the down files are embedded for the T055 rehearsal (see Scripts).
//
//go:embed *.sql
var scripts embed.FS

// Scripts returns the embedded numbered SQL files (N_name.up.sql and
// N_name.down.sql), byte for byte as mirrored in encore/api/migrations.
func Scripts() fs.FS { return scripts }

// Apply applies every embedded up migration not yet in the ledger.
func Apply(ctx context.Context, db *gorm.DB, adoptThrough int) error {
	return ApplyFS(ctx, db, scripts, adoptThrough, 0)
}

// ApplyFS is Apply over the up files of fsys, stopping after version through
// (0 = all). It exists for the T055 rehearsal: applying to an exact baseline,
// and proving that a failing or rewritten migration is refused and rolled
// back. Production upgrades use Apply (cmd/migrate).
func ApplyFS(ctx context.Context, db *gorm.DB, fsys fs.FS, adoptThrough, through int) error {
	if db.Dialector.Name() != "postgres" {
		return fmt.Errorf("versioned upgrades require PostgreSQL")
	}
	if adoptThrough < 0 || adoptThrough > 2 {
		return fmt.Errorf("adopt-through may only identify a verified legacy schema 1 or 2")
	}
	if through < 0 || (through > 0 && through < adoptThrough) {
		return fmt.Errorf("through must be 0 (all) or a version at or above adopt-through")
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtext(current_schema()), 19487211)").Error; e != nil {
			return e
		}
		if e := tx.Exec("CREATE TABLE IF NOT EXISTS schach_schema_migrations(version integer PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())").Error; e != nil {
			return e
		}
		entries, e := fs.ReadDir(fsys, ".")
		if e != nil {
			return e
		}
		names := []string{}
		for _, entry := range entries {
			if strings.HasSuffix(entry.Name(), ".up.sql") {
				names = append(names, entry.Name())
			}
		}
		version := func(n string) int { v, _ := strconv.Atoi(strings.SplitN(n, "_", 2)[0]); return v }
		sort.Slice(names, func(i, j int) bool { return version(names[i]) < version(names[j]) })
		var count int64
		if e := tx.Table("schach_schema_migrations").Count(&count).Error; e != nil {
			return e
		}
		// A database migrated by a newer release must not be served by this
		// older binary: its code would not know the newer schema's rules.
		var newest struct{ Version int }
		if e := tx.Raw("SELECT COALESCE(MAX(version),0) AS version FROM schach_schema_migrations").Scan(&newest).Error; e != nil {
			return e
		}
		if through > len(names) {
			return fmt.Errorf("through %d is beyond the newest migration %d", through, len(names))
		}
		if known := len(names); newest.Version > known {
			return fmt.Errorf("database schema version %d is newer than this release (%d); deploy the newer release or restore a matching backup", newest.Version, known)
		}
		if adoptThrough > 0 && count > 0 {
			return fmt.Errorf("adoption is only allowed with an empty migration ledger")
		}
		if adoptThrough > 0 {
			// Adoption is explicit; refuse a schema missing the legacy release surface.
			if e := tx.Exec("SELECT id,original_due_date,version FROM tasks LIMIT 0").Error; e != nil {
				return fmt.Errorf("legacy schema 1 not present: %w", e)
			}
			if adoptThrough == 2 {
				if e := tx.Exec("SELECT id,amount_minor,currency,version FROM expenses LIMIT 0").Error; e != nil {
					return fmt.Errorf("legacy schema 2 not present: %w", e)
				}
			}
		}
		for i, name := range names {
			v := version(name)
			if v != i+1 {
				return fmt.Errorf("noncontiguous migration version %d", v)
			}
			if through > 0 && v > through {
				break
			}
			data, e := fs.ReadFile(fsys, name)
			if e != nil {
				return e
			}
			sum := fmt.Sprintf("%x", sha256.Sum256(data))
			var stored struct{ SHA256 string }
			result := tx.Table("schach_schema_migrations").Where("version=?", v).Find(&stored)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected > 0 {
				if stored.SHA256 != sum {
					return fmt.Errorf("migration %d checksum changed; never rewrite an applied version", v)
				}
				continue
			}
			if v > adoptThrough {
				if e := tx.Exec(string(data)).Error; e != nil {
					return fmt.Errorf("migration %s: %w", name, e)
				}
			}
			if e := tx.Exec("INSERT INTO schach_schema_migrations(version,sha256) VALUES (?,?)", v, sum).Error; e != nil {
				return e
			}
		}
		return nil
	})
}
