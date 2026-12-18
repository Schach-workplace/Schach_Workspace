package platform

import (
	"net/http"
	"regexp"
	"strconv"
	"time"

	"gorm.io/gorm"
)

// Connect 2.0 T048.01: the files tab of a room and independently scoped file
// links.
//
// The files tab lists the attachments of the messages the caller can read
// in the room right now: clean (or unavailable) media bound to a message
// that is not removed and lies inside the caller's history window, newest
// first. It reads through the room scope, so it follows exactly the message
// read rule (an outsider gets the uniform 404; a removed, banned or departed
// person nothing).
//
// A file link carries IDs only (company, source room, media; see
// shared/communication/channelFiles.ts). Opening it resolves the file in its
// source room with the reader's own access there, never with the access of
// the room the link was posted in: a person who can read the room where the
// link was shared but not the source room is refused (QA-048-02, E027
// "restricted file denied"), and losing access to the source ends the link at
// the next request. A link never grants anything.

const (
	channelFilesDefaultLimit = 50
	channelFilesMaxLimit     = 100
)

var channelFilesCursor = regexp.MustCompile(`^([0-9]{1,19}):([A-Za-z0-9_-]{1,80})$`)

type channelFileView struct {
	ID             string `json:"id"`
	ConversationID string `json:"conversationId"`
	MessageID      string `json:"messageId"`
	UserID         string `json:"userId"`
	FileName       string `json:"fileName"`
	Size           int64  `json:"size"`
	MimeType       string `json:"mimeType"`
	SHA256         string `json:"sha256"`
	Kind           string `json:"kind"`
	State          string `json:"state"`
	Sequence       int64  `json:"sequence"`
	CreatedAt      string `json:"createdAt"`
}

// channelFileKind groups a file for the tab: image, audio, video or document.
func channelFileKind(m CommunicationMedia) string {
	if kind, _ := m.recordingType(); kind != "" {
		return kind
	}
	if in(m.MimeType, communicationImageTypes...) {
		return "image"
	}
	return "document"
}

func channelFile(m CommunicationMedia) channelFileView {
	return channelFileView{ID: m.ID, ConversationID: m.ConversationID, MessageID: m.MessageID, UserID: m.UserID, FileName: m.FileName, Size: m.Size, MimeType: m.MimeType, SHA256: m.SHA256, Kind: channelFileKind(m), State: m.State, Sequence: m.HistorySequence, CreatedAt: m.CreatedAt}
}

func unexpired(expiresAt string, now time.Time) bool {
	expiry, e := time.Parse(time.RFC3339Nano, expiresAt)
	return e == nil && now.Before(expiry)
}

func (s *Server) listChannelFiles(w http.ResponseWriter, r *http.Request) error {
	limit := channelFilesDefaultLimit
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 1 || n > channelFilesMaxLimit {
			return invalid("limit is 1 to " + strconv.Itoa(channelFilesMaxLimit) + ".")
		}
		limit = n
	}
	var beforeSeq int64
	beforeID := ""
	if raw := r.URL.Query().Get("before"); raw != "" {
		match := channelFilesCursor.FindStringSubmatch(raw)
		if match == nil {
			return invalid("Send the cursor from the previous page.")
		}
		var e error
		if beforeSeq, e = strconv.ParseInt(match[1], 10, 64); e != nil {
			return invalid("Send the cursor from the previous page.")
		}
		beforeID = match[2]
	}
	out := map[string]any{"files": []channelFileView{}}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		floor := a.HistoryFromSequence
		query := tx.Where("company_id=? AND conversation_id=? AND message_id<>? AND state IN ? AND history_sequence>=?", a.CompanyID, a.Conversation.ID, "", []string{"clean", "unavailable"}, floor).
			Where("EXISTS (SELECT 1 FROM messages m WHERE m.company_id=communication_media.company_id AND m.conversation_id=communication_media.conversation_id AND m.id=communication_media.message_id AND m.removed=? AND m.sequence>=?)", false, floor)
		if beforeID != "" {
			query = query.Where("(history_sequence<? OR (history_sequence=? AND id<?))", beforeSeq, beforeSeq, beforeID)
		}
		rows := []CommunicationMedia{}
		if e := query.Order("history_sequence DESC, id DESC").Limit(limit + 1).Find(&rows).Error; e != nil {
			return e
		}
		more := len(rows) > limit
		if more {
			rows = rows[:limit]
		}
		now := time.Now()
		files := []channelFileView{}
		for _, m := range rows {
			if unexpired(m.ExpiresAt, now) {
				files = append(files, channelFile(m))
			}
		}
		out["files"] = files
		if more && len(rows) > 0 {
			last := rows[len(rows)-1]
			out["nextCursor"] = strconv.FormatInt(last.HistorySequence, 10) + ":" + last.ID
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// resolveChannelFile opens a file link: the file's metadata in its source
// room, under the reader's own access there.
func (s *Server) resolveChannelFile(w http.ResponseWriter, r *http.Request) error {
	var file channelFileView
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		m, e := eligibleCommunicationMedia(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if m.MessageID == "" || !in(m.State, "clean", "unavailable") {
			return missing()
		}
		file = channelFile(m)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"file": file})
}

// boardExportMedia reports whether an unbound media row is a board export.
// Exports are read only through their board (T048.03), never through the
// generic media endpoints; a failed lookup counts as an export (fail closed).
func boardExportMedia(tx *gorm.DB, m CommunicationMedia) bool {
	var count int64
	if e := tx.Model(&ConnectBoardExport{}).Where("company_id=? AND media_id=?", m.CompanyID, m.ID).Count(&count).Error; e != nil {
		return true
	}
	return count > 0
}

func (s *Server) channelFileRoutes() {
	s.route("GET /api/companies/{cid}/conversations/{id}/files", s.listChannelFiles)
	s.route("GET /api/companies/{cid}/conversations/{id}/files/{mid}", s.resolveChannelFile)
}
