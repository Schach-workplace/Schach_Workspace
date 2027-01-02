package platform

import (
	"context"
	"sync"
	"time"

	"gorm.io/gorm"
)

// T051 integration: the content types of the Connect 2.0 line under the one
// retention job (connect_retention.go). Each replaces a job of its own that
// ignored holds and per-room retention: T040 meeting chat, polls and hands
// (RunMeetingChatRetention), T037 guest display names, T043 webinars
// (RunWebinarRetention), T044 recordings (RunRecordingRetention), T048 board
// exports, T050 workflow runs and T045 transcripts (RunCaptionRetention). A
// later content type adds its source to lineRetentionSources.

// lineRetentionSources lists the sources of this file, in registry order.
func (s *Server) lineRetentionSources() []retentionSource {
	return append(meetingRetentionSources(),
		webinarRetentionSource(),
		s.recordingRetentionSource(),
		transcriptRetentionSource(),
		s.boardExportRetentionSource(),
		workflowRunRetentionSource(),
		externalGuestRetentionSource(), // T052
	)
}

// meetingRetentionSources: meeting chat, polls, hand rows and guest display
// names follow the room's message retention (T040 product decision; guest
// names: decision of 2026-12-17). A hold on meeting chat keeps all four.
func meetingRetentionSources() []retentionSource {
	return []retentionSource{
		{Kind: "meeting_chat", Label: "Meeting chat", Class: retainMessages, Table: "connect_meeting_chat_messages", Age: "connect_meeting_chat_messages.created_at",
			Live: func(db *gorm.DB) *gorm.DB {
				return db.Model(&ConnectMeetingChatMessage{}).Where("NOT connect_meeting_chat_messages.content_purged")
			},
			Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
				return tx.Model(&ConnectMeetingChatMessage{}).Where("company_id=? AND id=? AND content_purged=?", item.CompanyID, item.ID, false).
					Updates(map[string]any{"body": "", "author_name": "", "request_hash": "", "content_purged": true}).Error
			}},
		{Kind: "meeting_polls", Label: "Meeting polls", HeldWith: "meeting_chat", Class: retainMessages, Table: "connect_meeting_polls", Age: "connect_meeting_polls.created_at",
			Live: func(db *gorm.DB) *gorm.DB {
				return db.Model(&ConnectMeetingPoll{}).Where("NOT connect_meeting_polls.content_purged")
			},
			Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
				if e := tx.Model(&ConnectMeetingPollVoter{}).Where("poll_id=?", item.ID).Updates(map[string]any{"choice": -1, "voted_at": nil}).Error; e != nil {
					return e
				}
				return tx.Model(&ConnectMeetingPoll{}).Where("company_id=? AND id=?", item.CompanyID, item.ID).
					Updates(map[string]any{"question": "Expired poll", "options": "[]", "state": "closed", "request_hash": "", "content_purged": true}).Error
			}},
		// A hand row has no id: one item is an occurrence. Its purge deletes
		// only the rows older than the cutoff, never a newer one of the same
		// occurrence.
		{Kind: "meeting_hands", Label: "Raised hands", HeldWith: "meeting_chat", Class: retainMessages, Table: "connect_meeting_hands", IDExpr: "connect_meeting_hands.occurrence_id", Age: "connect_meeting_hands.raised_at", Quiet: true,
			Live: func(db *gorm.DB) *gorm.DB {
				return db.Model(&ConnectMeetingHand{}).Where("connect_meeting_hands.raised_at IS NOT NULL")
			},
			Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
				return tx.Where("company_id=? AND occurrence_id=? AND raised_at<?", item.CompanyID, item.ID, item.Cutoff).Delete(&ConnectMeetingHand{}).Error
			}},
		// T037: a guest's display name goes with that meeting's chat, counted
		// from the occurrence's end. The guest row stays ("Former guest").
		{Kind: "guest_names", Label: "Guest names", HeldWith: "meeting_chat", Class: retainMessages, Table: "connect_meeting_guests", Age: "gocc.end_at",
			Live: func(db *gorm.DB) *gorm.DB {
				return db.Model(&ConnectMeetingGuest{}).Joins("JOIN connect_meeting_occurrences gocc ON gocc.id=connect_meeting_guests.occurrence_id AND gocc.company_id=connect_meeting_guests.company_id").
					Where("connect_meeting_guests.display_name<>''")
			},
			Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
				// The company that the guest typed goes with the name
				if e := tx.Model(&ConnectMeetingGuestRequest{}).Where("company_id=? AND guest_id=?", item.CompanyID, item.ID).Update("company_name", "").Error; e != nil {
					return e
				}
				return tx.Model(&ConnectMeetingGuest{}).Where("company_id=? AND id=?", item.CompanyID, item.ID).Update("display_name", "").Error
			}},
	}
}

// formerGuestName is shown for a guest whose name retention removed.
const formerGuestName = "Former guest"

func guestDisplayName(name string) string {
	if name == "" {
		return formerGuestName
	}
	return name
}

// webinarRetentionSource deletes the registrations and questions of a
// webinar and clears its text once the event (its close, or its start when
// nobody closed it) is older than the message retention (T043).
func webinarRetentionSource() retentionSource {
	return retentionSource{Kind: "webinars", Label: "Webinar registrations and questions", Class: retainMessages, Table: "connect_webinars", Age: "COALESCE(connect_webinars.closed_at,connect_webinars.starts_at)",
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&ConnectWebinar{}).Where("NOT connect_webinars.content_purged")
		},
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			var w ConnectWebinar
			if e := lockCommunicationRow(tx, "UPDATE").First(&w, "company_id=? AND id=?", item.CompanyID, item.ID).Error; e != nil {
				return e
			}
			for _, model := range []any{&ConnectWebinarRegistration{}, &ConnectWebinarQuestion{}} {
				if e := tx.Where("webinar_id=?", w.ID).Delete(model).Error; e != nil {
					return e
				}
			}
			now := time.Now().UTC()
			if w.State == webinarOpen {
				w.State, w.ClosedAt = webinarClosed, &now
			}
			w.Title, w.Description, w.ContentPurged, w.UpdatedAt = webinarPurgedTitle, "", true, now
			w.Version++
			return tx.Save(&w).Error
		}}
}

// RunWebinarHousekeeping is what remains of T043's own job: settled provider
// permission rows older than a day, and the registrations of people who lost
// access (unless a hold on webinars keeps them; a kept row grants nothing,
// every read applies currentRegistrationSQL).
func (s *Server) RunWebinarHousekeeping(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	db := s.db.WithContext(ctx)
	if e := db.Where("done=? AND updated_at<?", true, now.AddDate(0, 0, -1)).Delete(&ConnectMeetingProviderOp{}).Error; e != nil {
		return 0, e
	}
	free, args := webinarRegistrationNotHeld()
	res := db.Where("NOT ("+currentRegistrationSQL+")", true, true, true).Where(free, args...).Delete(&ConnectWebinarRegistration{})
	return int(res.RowsAffected), res.Error
}

// webinarRegistrationNotHeld matches registrations no hold on webinars keeps.
func webinarRegistrationNotHeld() (string, []any) {
	held, args := activeHoldSQL("connect_webinar_registrations.company_id", "connect_webinar_registrations.conversation_id", "connect_webinar_registrations.webinar_id", "", "webinars")
	return "NOT " + held, args
}

// recordingRetentionSource expires ready recordings at ready_at plus the
// room's recording retention (90 days at most), unless an audited hold keeps
// them (T044.03), and only when the people were told before and the time they
// were told is over (RunRecordingExpiryNotices). The expired state commits with the transition audit and a
// queued discard job; After deletes the bytes at once with the key read
// again, and the discard job retries a failed delete.
func (s *Server) recordingRetentionSource() retentionSource {
	return retentionSource{Kind: "recordings", Label: "Call recordings", Class: retainRecordings, Table: "connect_call_recordings", Age: "connect_call_recordings.ready_at",
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&ConnectCallRecording{}).Where("connect_call_recordings.state=? AND connect_call_recordings.ready_at IS NOT NULL", recordingReady)
		},
		Ready: func(db *gorm.DB, now time.Time) *gorm.DB {
			return db.Where("connect_call_recordings.expiry_warned_at IS NOT NULL AND connect_call_recordings.expires_at<=?", now.UTC())
		},
		Purge: func(tx *gorm.DB, item retentionItem, c Conversation) error {
			var found ConnectCallRecording
			if e := tx.First(&found, "company_id=? AND id=?", item.CompanyID, item.ID).Error; e != nil {
				return e
			}
			// Lock order: room (held), call, recording.
			var call CommunicationCall
			if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", found.CompanyID, found.CallID).Error; e != nil {
				return e
			}
			var rec ConnectCallRecording
			if e := lockCommunicationRow(tx, "UPDATE").First(&rec, "id=?", found.ID).Error; e != nil {
				return e
			}
			moved, e := s.moveRecording(tx, &rec, recordingExpired, "retention", "worker", time.Now().UTC())
			if e != nil || !moved {
				return e
			}
			return recordingChanged(tx, &conversationScope{CompanyID: c.CompanyID, Conversation: c}, rec)
		},
		After: func(ctx context.Context, item retentionItem) error {
			// The item carries no key: read the row again. Its state is
			// expired, so nothing authorizes the key any more.
			var rec ConnectCallRecording
			if e := s.db.WithContext(ctx).First(&rec, "company_id=? AND id=?", item.CompanyID, item.ID).Error; e != nil {
				return e
			}
			if s.opts.MediaStore == nil || rec.ArtifactKey == "" || rec.State == recordingReady {
				return nil
			}
			return s.opts.MediaStore.Delete(withMediaCompany(ctx, rec.CompanyID), rec.ArtifactKey)
		}}
}

// transcriptRetentionSource deletes the text of ended transcripts (T045.04)
// at ended_at plus the room's recording retention (90 days at most), unless
// an audited hold on transcripts, or on recordings, keeps them. closeTranscript
// deletes the segments and their revisions, fires the T046 change hook
// (transcriptSourceChanged, reason source_expired) and audits; the session
// row and the consent ledger stay (they hold no speech). Minutes of meetings
// are not deleted by their age (owner, 2 January 2027).
func transcriptRetentionSource() retentionSource {
	return retentionSource{Kind: "transcripts", Label: "Meeting transcripts", HeldWith: "recordings", Class: retainTranscripts, Table: "connect_caption_sessions", Age: "connect_caption_sessions.ended_at",
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&ConnectCaptionSession{}).Where("connect_caption_sessions.state=? AND connect_caption_sessions.ended_at IS NOT NULL AND connect_caption_sessions.purpose<>?", captionEnded, captionPurposeMinutes)
		},
		Purge: func(tx *gorm.DB, item retentionItem, c Conversation) error {
			var found ConnectCaptionSession
			if e := tx.First(&found, "company_id=? AND id=?", item.CompanyID, item.ID).Error; e != nil {
				return e
			}
			// Lock order (withCaptionsLocked): room (held), call, session.
			var call CommunicationCall
			if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", found.CompanyID, found.CallID).Error; e != nil {
				return e
			}
			var session ConnectCaptionSession
			if e := lockCommunicationRow(tx, "UPDATE").First(&session, "id=?", found.ID).Error; e != nil {
				return e
			}
			if session.State != captionEnded {
				return nil
			}
			if e := closeTranscript(tx, &session, captionExpired, "retention", "", time.Now().UTC()); e != nil {
				return e
			}
			return appendCommunicationEventWithCall(tx, &conversationScope{CompanyID: c.CompanyID, Conversation: c}, eventCallCaptionsChanged, "", 0, session.CallID)
		}}
}

// boardExportRetentionSource purges board exports (T048) by their age once a
// file retention was chosen, like shared files. Without one they expire by
// their stamp (RunMediaCleanup, which also honours holds). Live boards have
// no automatic expiry (decision of 2026-12-17) and are not registered.
func (s *Server) boardExportRetentionSource() retentionSource {
	// purged remembers the media of a purged export for After: the export
	// row is gone by then.
	purged := &sync.Map{}
	return retentionSource{Kind: "board_exports", Label: "Board exports", HeldWith: "files", Class: retainFiles, Table: "connect_board_exports", Age: "substr(connect_board_exports.created_at,1,19)", TextAge: true,
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&ConnectBoardExport{})
		},
		Applies: func(r effectiveRetention) bool { return r.filesManaged },
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			var x ConnectBoardExport
			if e := tx.First(&x, "company_id=? AND id=?", item.CompanyID, item.ID).Error; e != nil {
				return e
			}
			var media []CommunicationMedia
			if e := tx.Where("company_id=? AND id=?", x.CompanyID, x.MediaID).Limit(1).Find(&media).Error; e != nil {
				return e
			}
			if e := purgeBoardExportRows(tx, []ConnectBoardExport{x}, media); e != nil {
				return e
			}
			purged.Store(item.ID, x.MediaID)
			return nil
		},
		After: func(ctx context.Context, item retentionItem) error {
			mediaID, ok := purged.LoadAndDelete(item.ID)
			if !ok || mediaID.(string) == "" {
				return nil
			}
			// A failed delete leaves purged bytes that RunMediaReconcile removes.
			return s.deletePurgedMedia(ctx, CommunicationMedia{ID: mediaID.(string), CompanyID: item.CompanyID})
		}}
}

// workflowRunMaxDays: finished workflow runs are housekept after 90 days
// (decision of 2026-12-17).
const workflowRunMaxDays = 90

// workflowRunRetentionSource deletes finished workflow runs (T050) after 90
// days, or sooner when the room keeps messages for less: trigger_context can
// hold a form's text, which must not outlive the room's messages. Effects go
// first (foreign key). Without its effect a message no longer counts as
// automated for loop prevention and loses its "Automated" badge.
func workflowRunRetentionSource() retentionSource {
	return retentionSource{Kind: "workflow_runs", Label: "Workflow runs", Class: retainMessages, Table: "connect_workflow_runs", Age: "connect_workflow_runs.finished_at",
		Days: func(r effectiveRetention) int { return min(workflowRunMaxDays, r.Messages.Days) },
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&ConnectWorkflowRun{}).Where("connect_workflow_runs.finished_at IS NOT NULL")
		},
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			if e := tx.Where("company_id=? AND run_id=?", item.CompanyID, item.ID).Delete(&ConnectWorkflowEffect{}).Error; e != nil {
				return e
			}
			return tx.Where("company_id=? AND id=?", item.CompanyID, item.ID).Delete(&ConnectWorkflowRun{}).Error
		}}
}
