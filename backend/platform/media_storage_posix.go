//go:build !windows

package platform

import (
	"os"
	"path/filepath"
)

// commitMediaFile publishes the synced object and makes its directory entry durable.
func commitMediaFile(temporary, target string) error {
	if err := os.Rename(temporary, target); err != nil {
		return err
	}
	directory, err := os.Open(filepath.Dir(target))
	if err != nil {
		return err
	}
	defer directory.Close()
	return directory.Sync()
}
