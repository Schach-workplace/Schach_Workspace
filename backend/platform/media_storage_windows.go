package platform

import (
	"os"
	"strings"

	"golang.org/x/sys/windows"
)

// mediaMovePath preserves extended-length paths, as Go's os.Rename does.
// FileMediaStore supplies absolute paths from its resolved root directory.
func mediaMovePath(path string) (*uint16, error) {
	if !strings.HasPrefix(path, `\\?\`) && !strings.HasPrefix(path, `\\.\`) {
		if strings.HasPrefix(path, `\\`) {
			path = `\\?\UNC\` + path[2:]
		} else {
			path = `\\?\` + path
		}
	}
	return windows.UTF16PtrFromString(path)
}

// Windows cannot flush a directory handle with os.File.Sync. Publish the
// already-flushed temporary object using a same-volume write-through rename.
// Omitting MOVEFILE_COPY_ALLOWED prevents fallback to a non-atomic copy/delete.
// See https://learn.microsoft.com/windows/win32/api/winbase/nf-winbase-movefileexw.
func commitMediaFile(temporary, target string) error {
	from, err := mediaMovePath(temporary)
	if err != nil {
		return &os.LinkError{Op: "rename", Old: temporary, New: target, Err: err}
	}
	to, err := mediaMovePath(target)
	if err != nil {
		return &os.LinkError{Op: "rename", Old: temporary, New: target, Err: err}
	}
	if err := windows.MoveFileEx(from, to, windows.MOVEFILE_REPLACE_EXISTING|windows.MOVEFILE_WRITE_THROUGH); err != nil {
		return &os.LinkError{Op: "rename", Old: temporary, New: target, Err: err}
	}
	return nil
}
