// Package mediatool holds what the Connect media operator tools
// (cmd/media-inventory, cmd/media-reconcile) share: selecting the database
// and the object store the same way.
package mediatool

import (
	"context"
	"errors"
	"os"

	"gorm.io/driver/postgres"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"schach.local/workspace/backend/platform"
)

// OpenDatabase opens PostgreSQL from DATABASE_URL, or an explicit existing
// SQLite evaluation file; never both, never a new file. The returned close
// function releases the pool.
func OpenDatabase(file string) (*gorm.DB, func(), error) {
	var dialector gorm.Dialector
	if dsn := os.Getenv("DATABASE_URL"); dsn != "" {
		if file != "" {
			return nil, nil, errors.New("select DATABASE_URL or --db, not both")
		}
		dialector = postgres.Open(dsn)
	} else {
		if file == "" {
			return nil, nil, errors.New("DATABASE_URL or explicit --db is required")
		}
		if _, err := os.Stat(file); err != nil {
			return nil, nil, err
		}
		dialector = sqlite.Open(file)
	}
	db, err := gorm.Open(dialector, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		return nil, nil, errors.New("cannot open selected database")
	}
	sqlDB, err := db.DB()
	if err != nil {
		return nil, nil, err
	}
	return db, func() { _ = sqlDB.Close() }, nil
}

// Store returns the filesystem store at root when root is given, otherwise
// the store configured by MEDIA_STORAGE, MEDIA_ROOT and MEDIA_S3_*.
func Store(ctx context.Context, root string) (platform.MediaStore, error) {
	if root != "" {
		if info, err := os.Stat(root); err != nil || !info.IsDir() {
			return nil, errors.New("media root must be an existing directory")
		}
		return platform.NewFileMediaStore(root)
	}
	return platform.MediaStoreFromEnvironment(ctx)
}
