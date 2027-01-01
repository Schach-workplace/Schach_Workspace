package platform

import (
	"context"
	"log/slog"
	"net/http"
	"sort"
	"strconv"
	"time"

	"gorm.io/gorm"
)

// Personal storage (owner, 1 January 2027). Every person has the same space for
// what they bring into the company: files that they send in chats, recordings
// that they start, and the meeting notes (transcript and recap) that they make.
// There is no limit for the company. Everything is stored once, so a person gets
// space back only when the one copy goes, for everybody. Files of a task belong
// to the task and do not count.

const (
	storageFile       = "file"
	storageRecording  = "recording"
	storageTranscript = "transcript"
	storageRecap      = "recap"

	storageKindNotes = "notes"

	storagePage      = 30
	storageMaxOffset = 20000
)

var storageKinds = []string{"image", "video", "audio", "document", storageRecording, storageKindNotes}

func storageFull() error {
	return &apiError{Status: 422, Code: "storage_full", Message: "Your storage is full. Open My storage and delete what you do not need any more."}
}

// textBytes is the SQL for the stored size of a text in bytes.
func textBytes(tx *gorm.DB, column string) string {
	if tx.Dialector.Name() == "postgres" {
		return "octet_length(" + column + "::text)"
	}
	return "length(CAST(" + column + " AS BLOB))"
}

// storedMedia are the chat files that use the space of a person. What ended (its
// message was removed, an upload was never sent) waits for the cleanup and does
// not count any more.
func storedMedia(tx *gorm.DB, companyID, userID string, now time.Time) *gorm.DB {
	return tx.Model(&CommunicationMedia{}).Where("company_id=? AND user_id=? AND state<>? AND expires_at>?", companyID, userID, "purged", now.UTC().Format(time.RFC3339Nano))
}

func storedTranscripts(tx *gorm.DB, companyID, userID string) *gorm.DB {
	size := "(SELECT COALESCE(sum(" + textBytes(tx, "g.text") + "),0) FROM connect_caption_segments g WHERE g.company_id=connect_caption_sessions.company_id AND g.session_id=connect_caption_sessions.id)"
	return tx.Table("(?) AS stored", tx.Model(&ConnectCaptionSession{}).Select("id, conversation_id, call_id, started_at AS created, expires_at AS expires, "+size+" AS size").Where("company_id=? AND requested_by=? AND state=?", companyID, userID, captionEnded)).Where("size>0")
}

func storedRecaps(tx *gorm.DB, companyID, userID string) *gorm.DB {
	items := "(SELECT COALESCE(sum(" + textBytes(tx, "i.title") + "+" + textBytes(tx, "i.description") + "),0) FROM connect_meeting_recap_items i WHERE i.company_id=connect_meeting_recaps.company_id AND i.recap_id=connect_meeting_recaps.id)"
	return tx.Table("(?) AS stored", tx.Model(&ConnectMeetingRecap{}).Select("id, conversation_id, call_id, created_at AS created, "+textBytes(tx, "summary")+"+"+items+" AS size").Where("company_id=? AND created_by=? AND state=?", companyID, userID, recapStateApproved))
}

type storageSum struct {
	Kind  string `json:"kind"`
	Count int64  `json:"count"`
	Bytes int64  `json:"bytes"`
}

// storageUsed is all that a person has stored, in bytes.
func storageUsed(tx *gorm.DB, companyID, userID string, now time.Time) (int64, error) {
	var total int64
	for _, q := range []*gorm.DB{
		storedMedia(tx, companyID, userID, now).Select("COALESCE(sum(size),0)"),
		tx.Model(&ConnectCallRecording{}).Where("company_id=? AND requested_by=? AND state IN ?", companyID, userID, []string{recordingProcessing, recordingReady}).Select("COALESCE(sum(artifact_size),0)"),
		storedTranscripts(tx, companyID, userID).Select("COALESCE(sum(size),0)"),
		storedRecaps(tx, companyID, userID).Select("COALESCE(sum(size),0)"),
	} {
		var n int64
		if e := q.Scan(&n).Error; e != nil {
			return 0, e
		}
		total += n
	}
	return total, nil
}

// storageSums splits the use by kind. Every kind is there, also an empty one.
func storageSums(tx *gorm.DB, companyID, userID string, now time.Time) ([]storageSum, error) {
	sums := map[string]*storageSum{}
	for _, kind := range storageKinds {
		sums[kind] = &storageSum{Kind: kind}
	}
	// The name decides too: a voice note is a video for the browser that made it
	var files []CommunicationMedia
	if e := storedMedia(tx, companyID, userID, now).Select("file_name", "mime_type", "size").Find(&files).Error; e != nil {
		return nil, e
	}
	for _, m := range files {
		sum := sums[channelFileKind(m)]
		sum.Count++
		sum.Bytes += m.Size
	}
	for _, part := range []struct {
		kind string
		q    *gorm.DB
		size string
	}{
		{storageRecording, tx.Model(&ConnectCallRecording{}).Where("company_id=? AND requested_by=? AND state IN ?", companyID, userID, []string{recordingProcessing, recordingReady}), "artifact_size"},
		{storageKindNotes, storedTranscripts(tx, companyID, userID), "size"},
		{storageKindNotes, storedRecaps(tx, companyID, userID), "size"},
	} {
		var row struct{ Count, Bytes int64 }
		if e := part.q.Select("count(*) AS count, COALESCE(sum(" + part.size + "),0) AS bytes").Scan(&row).Error; e != nil {
			return nil, e
		}
		sums[part.kind].Count += row.Count
		sums[part.kind].Bytes += row.Bytes
	}
	out := []storageSum{}
	for _, kind := range storageKinds {
		out = append(out, *sums[kind])
	}
	return out, nil
}

type storageItem struct {
	Type           string     `json:"type"`
	ID             string     `json:"id"`
	Kind           string     `json:"kind"`
	Name           string     `json:"name"` // of the file, or the title of the meeting
	Size           int64      `json:"size"`
	CreatedAt      time.Time  `json:"createdAt"`
	ExpiresAt      *time.Time `json:"expiresAt,omitempty"` // only what the company deletes by itself
	ConversationID string     `json:"conversationId"`
	MessageID      string     `json:"messageId,omitempty"`
	CallID         string     `json:"callId,omitempty"`
	RoomKind       string     `json:"roomKind,omitempty"`
	RoomTitle      string     `json:"roomTitle,omitempty"` // empty after the person left the chat
	// CanOpen: the person is in the chat, so the file can be opened and saved.
	CanOpen bool `json:"canOpen"`
}

// readStorage: GET /storage?kind=&sort=new|large&offset=. How much is used, by
// kind, and one page of what is stored.
func (s *Server) readStorage(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query()
	kind, order := query.Get("kind"), query.Get("sort")
	if kind != "" && !in(kind, storageKinds...) {
		return invalid("Choose a kind of file.")
	}
	if order != "" && !in(order, "new", "large") {
		return invalid("Sort by new or large.")
	}
	offset := 0
	if raw := query.Get("offset"); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 0 || n > storageMaxOffset {
			return invalid("Send the offset from the previous page.")
		}
		offset = n
	}
	out := map[string]any{"limitBytes": s.opts.MediaUserQuotaBytes}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		now := time.Now().UTC()
		sums, e := storageSums(tx, a.CompanyID, a.UserID, now)
		if e != nil {
			return e
		}
		used := int64(0)
		for _, sum := range sums {
			used += sum.Bytes
		}
		items, more, e := storageItems(tx, a, kind, order == "large", offset, now)
		if e != nil {
			return e
		}
		out["usedBytes"], out["kinds"], out["items"] = used, sums, items
		if more && offset+storagePage <= storageMaxOffset {
			out["nextOffset"] = offset + storagePage
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func storageItems(tx *gorm.DB, a *conversationScope, kind string, large bool, offset int, now time.Time) ([]storageItem, bool, error) {
	all := []storageItem{}
	wanted := offset + storagePage + 1 // of each source, so that the merged page is right
	by := func(size, created string) string {
		if large {
			return size + " DESC, id"
		}
		return created + " DESC, id"
	}
	if kind == "" || !in(kind, storageRecording, storageKindNotes) {
		q := storedMedia(tx, a.CompanyID, a.UserID, now).Order(by("size", "created_at"))
		if kind == "" {
			q = q.Limit(wanted)
		}
		var files []CommunicationMedia
		if e := q.Find(&files).Error; e != nil {
			return nil, false, e
		}
		for _, m := range files {
			fileKind := channelFileKind(m)
			if kind != "" && fileKind != kind {
				continue
			}
			created, _ := time.Parse(time.RFC3339Nano, m.CreatedAt)
			all = append(all, storageItem{Type: storageFile, ID: m.ID, Kind: fileKind, Name: m.FileName, Size: m.Size, CreatedAt: created, ConversationID: m.ConversationID, MessageID: m.MessageID, CanOpen: m.MessageID != "" && m.State == "clean"})
		}
	}
	if kind == "" || kind == storageRecording {
		var rows []ConnectCallRecording
		if e := tx.Where("company_id=? AND requested_by=? AND state=?", a.CompanyID, a.UserID, recordingReady).Order(by("artifact_size", "requested_at")).Limit(wanted).Find(&rows).Error; e != nil {
			return nil, false, e
		}
		for _, rec := range rows {
			all = append(all, storageItem{Type: storageRecording, ID: rec.ID, Kind: storageRecording, Size: rec.ArtifactSize, CreatedAt: rec.RequestedAt, ExpiresAt: rec.ExpiresAt, ConversationID: rec.ConversationID, CallID: rec.CallID, CanOpen: true})
		}
	}
	if kind == "" || kind == storageKindNotes {
		for _, source := range []struct {
			name string
			q    *gorm.DB
		}{{storageTranscript, storedTranscripts(tx, a.CompanyID, a.UserID)}, {storageRecap, storedRecaps(tx, a.CompanyID, a.UserID)}} {
			var rows []struct {
				ID, ConversationID, CallID string
				Created                    time.Time
				Expires                    *time.Time
				Size                       int64
			}
			if e := source.q.Order(by("size", "created")).Limit(wanted).Scan(&rows).Error; e != nil {
				return nil, false, e
			}
			for _, row := range rows {
				all = append(all, storageItem{Type: source.name, ID: row.ID, Kind: storageKindNotes, Size: row.Size, CreatedAt: row.Created, ExpiresAt: row.Expires, ConversationID: row.ConversationID, CallID: row.CallID, CanOpen: true})
			}
		}
	}
	sort.SliceStable(all, func(i, j int) bool {
		if large && all[i].Size != all[j].Size {
			return all[i].Size > all[j].Size
		}
		if !all[i].CreatedAt.Equal(all[j].CreatedAt) {
			return all[i].CreatedAt.After(all[j].CreatedAt)
		}
		return all[i].ID < all[j].ID
	})
	if offset >= len(all) {
		return []storageItem{}, false, nil
	}
	all = all[offset:]
	more := len(all) > storagePage
	if more {
		all = all[:storagePage]
	}
	return all, more, nameStorageItems(tx, a, all)
}

// nameStorageItems adds the chat and the title of the meeting. Somebody who left
// the chat does not learn its name of today and cannot open the file there; they
// can still delete it.
func nameStorageItems(tx *gorm.DB, a *conversationScope, items []storageItem) error {
	if len(items) == 0 {
		return nil
	}
	ids := []string{}
	views := []*callRecordingView{}
	byItem := map[int]*callRecordingView{}
	for i, item := range items {
		ids = append(ids, item.ConversationID)
		if item.CallID != "" {
			view := &callRecordingView{CallID: item.CallID, ConversationID: item.ConversationID, RequestedAt: item.CreatedAt}
			views, byItem[i] = append(views, view), view
		}
	}
	type room struct{ ID, Kind, Title string }
	var rooms []room
	member := "EXISTS (SELECT 1 FROM conversation_members m WHERE m.company_id=conversations.company_id AND m.conversation_id=conversations.id AND m.user_id=? AND m.active=?)"
	if e := tx.Model(&Conversation{}).Select("id", "kind", "title").Where("company_id=? AND id IN ? AND "+member, a.CompanyID, ids, a.UserID, true).Scan(&rooms).Error; e != nil {
		return e
	}
	// A private chat has the name of the other person
	var partners []struct{ ConversationID, Name string }
	if e := tx.Raw(`SELECT m.conversation_id, u.name FROM conversation_members m JOIN conversations c ON c.company_id=m.company_id AND c.id=m.conversation_id JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND c.kind=? AND m.conversation_id IN ? AND m.user_id<>?`, a.CompanyID, "dm", ids, a.UserID).Scan(&partners).Error; e != nil {
		return e
	}
	known := map[string]room{}
	for _, one := range rooms {
		known[one.ID] = one
	}
	for _, partner := range partners {
		if one, ok := known[partner.ConversationID]; ok {
			one.Title = partner.Name
			known[partner.ConversationID] = one
		}
	}
	if e := recordingListTitles(tx, a.CompanyID, views); e != nil {
		return e
	}
	for i := range items {
		one, here := known[items[i].ConversationID]
		items[i].RoomKind, items[i].RoomTitle = one.Kind, one.Title
		items[i].CanOpen = items[i].CanOpen && here
		if view := byItem[i]; view != nil {
			items[i].Name = view.MeetingTitle
			if items[i].Name == "" {
				items[i].Name = one.Title
			}
		}
	}
	return nil
}

// deleteStorageItem: DELETE /storage/{type}/{item}. Only the person who stored it
// may do so, also after they left the chat. It goes for everybody. A hold of the
// company keeps it.
func (s *Server) deleteStorageItem(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("item")
	if !clean(id, 80) || id == "" {
		return missing()
	}
	var after func(context.Context)
	var used int64
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		switch r.PathValue("type") {
		case storageFile:
			after, e = s.deleteStoredFile(tx, a, id)
		case storageRecording:
			after, e = s.deleteStoredRecording(tx, a, id)
		case storageTranscript:
			after, e = s.deleteStoredTranscript(tx, a, id)
		case storageRecap:
			after, e = s.deleteStoredRecap(tx, a, id)
		default:
			e = missing()
		}
		if e != nil {
			return e
		}
		used, e = storageUsed(tx, a.CompanyID, a.UserID, time.Now())
		return e
	})
	if e != nil {
		return e
	}
	if after != nil {
		after(context.WithoutCancel(r.Context()))
	}
	return respond(w, 200, map[string]any{"ok": true, "usedBytes": used, "limitBytes": s.opts.MediaUserQuotaBytes})
}

// storageRoom locks the chat of an item, because its event gets the next number.
func storageRoom(tx *gorm.DB, a *conversationScope, conversationID string) (*conversationScope, error) {
	var room Conversation
	if e := lockCommunicationRow(tx, "UPDATE").First(&room, "company_id=? AND id=?", a.CompanyID, conversationID).Error; e != nil {
		return nil, e
	}
	return &conversationScope{CompanyID: a.CompanyID, UserID: a.UserID, Conversation: room}, nil
}

func (s *Server) deleteStoredFile(tx *gorm.DB, a *conversationScope, id string) (func(context.Context), error) {
	own := func(q *gorm.DB) *gorm.DB {
		return q.Where("company_id=? AND id=? AND user_id=? AND state<>?", a.CompanyID, id, a.UserID, "purged")
	}
	var m CommunicationMedia
	if e := own(tx).First(&m).Error; e != nil {
		return nil, missing()
	}
	room, e := storageRoom(tx, a, m.ConversationID)
	if e != nil {
		return nil, e
	}
	if e := own(lockCommunicationRow(tx, "UPDATE")).First(&m).Error; e != nil {
		return nil, missing()
	}
	if e := refuseHeldDelete(tx, a.CompanyID, m.ConversationID, m.ID, "file", "files"); e != nil {
		return nil, e
	}
	before := m.State
	if m.MessageID == "" {
		var exports []ConnectBoardExport
		if e := tx.Where("company_id=? AND media_id=?", a.CompanyID, m.ID).Find(&exports).Error; e != nil {
			return nil, e
		}
		if len(exports) > 0 {
			if e := purgeBoardExportRows(tx, exports, []CommunicationMedia{m}); e != nil {
				return nil, e
			}
		} else {
			if e := tx.Model(&m).Updates(map[string]any{"state": "purged", "deleted_by": a.UserID}).Error; e != nil {
				return nil, e
			}
		}
	} else {
		if e := tx.Model(&m).Updates(map[string]any{"state": "purged", "deleted_by": a.UserID}).Error; e != nil {
			return nil, e
		}
		// What was made from the file (a transcript, a summary) goes with it
		if e := invalidateIntelligenceConversation(tx, a.CompanyID, m.ConversationID, m.MessageID, true); e != nil {
			return nil, e
		}
		var parent Message
		if e := tx.Select("id", "sequence", "removed").First(&parent, "company_id=? AND id=?", a.CompanyID, m.MessageID).Error; e != nil {
			return nil, e
		}
		if !parent.Removed {
			if e := appendCommunicationEvent(tx, room, eventMessageEdited, parent.ID, parent.Sequence); e != nil {
				return nil, e
			}
		}
	}
	if e := connectAudit(tx, a.CompanyID, a.UserID, "media:"+m.ID, "connect_file_deleted", map[string]any{"state": before}, map[string]any{"state": "purged", "size": m.Size, "messageId": m.MessageID}); e != nil {
		return nil, e
	}
	return func(ctx context.Context) {
		if e := s.deletePurgedMedia(ctx, m); e != nil {
			slog.Warn("deleted file: bytes not removed; reconcile removes them", "media", m.ID)
		}
	}, nil
}

func (s *Server) deleteStoredRecording(tx *gorm.DB, a *conversationScope, id string) (func(context.Context), error) {
	var rec ConnectCallRecording
	if e := tx.First(&rec, "company_id=? AND id=? AND requested_by=?", a.CompanyID, id, a.UserID).Error; e != nil {
		return nil, missing()
	}
	room, e := storageRoom(tx, a, rec.ConversationID)
	if e != nil {
		return nil, e
	}
	if e := lockCommunicationRow(tx, "UPDATE").First(&rec, "id=?", rec.ID).Error; e != nil || rec.State != recordingReady {
		return nil, missing()
	}
	if e := refuseHeldDelete(tx, rec.CompanyID, rec.ConversationID, rec.ID, "recording", "recordings"); e != nil {
		return nil, e
	}
	moved, e := s.moveRecording(tx, &rec, recordingDeleted, "host_deleted", a.UserID, time.Now().UTC())
	if e != nil {
		return nil, e
	}
	if !moved {
		return nil, recordingNotActive()
	}
	if e := appendCommunicationEventWithCall(tx, room, eventCallRecordingChanged, "", 0, rec.CallID); e != nil {
		return nil, e
	}
	return func(ctx context.Context) { s.deleteRecordingBytes(ctx, rec) }, nil
}

func (s *Server) deleteStoredTranscript(tx *gorm.DB, a *conversationScope, id string) (func(context.Context), error) {
	var session ConnectCaptionSession
	if e := tx.First(&session, "company_id=? AND id=? AND requested_by=?", a.CompanyID, id, a.UserID).Error; e != nil {
		return nil, missing()
	}
	room, e := storageRoom(tx, a, session.ConversationID)
	if e != nil {
		return nil, e
	}
	if e := lockCommunicationRow(tx, "UPDATE").First(&session, "id=?", session.ID).Error; e != nil || session.State != captionEnded {
		return nil, missing()
	}
	if e := refuseHeldDelete(tx, session.CompanyID, session.ConversationID, session.ID, "transcript", "transcripts", "recordings"); e != nil {
		return nil, e
	}
	if e := closeTranscript(tx, &session, captionDeleted, "host_deleted", a.UserID, time.Now().UTC()); e != nil {
		return nil, e
	}
	if e := appendCommunicationEventWithCall(tx, room, eventCallCaptionsChanged, "", 0, session.CallID); e != nil {
		return nil, e
	}
	return func(context.Context) {
		s.captions.finish(session.ID, false)
		s.captions.line.forget(session.ID)
	}, nil
}

// deleteStoredRecap deletes a recap. Minutes that the server wrote go together
// with the record they were made from.
func (s *Server) deleteStoredRecap(tx *gorm.DB, a *conversationScope, id string) (func(context.Context), error) {
	var recap ConnectMeetingRecap
	if e := tx.First(&recap, "company_id=? AND id=? AND created_by=? AND state=?", a.CompanyID, id, a.UserID, recapStateApproved).Error; e != nil {
		return nil, missing()
	}
	if recap.Origin == recapOriginAuto {
		room, e := storageRoom(tx, a, recap.ConversationID)
		if e != nil {
			return nil, e
		}
		return s.deleteMinutes(tx, room, &recap, a.UserID)
	}
	if e := refuseHeldDelete(tx, recap.CompanyID, recap.ConversationID, recap.TranscriptID, "recap", "transcripts", "recordings"); e != nil {
		return nil, e
	}
	return nil, markRecapStale(tx, &recap, recapStateDiscarded, "", a.UserID)
}

func (s *Server) personalStorageRoutes() {
	s.route("GET /api/companies/{cid}/storage", s.readStorage)
	s.route("DELETE /api/companies/{cid}/storage/{type}/{item}", s.deleteStorageItem)
}
