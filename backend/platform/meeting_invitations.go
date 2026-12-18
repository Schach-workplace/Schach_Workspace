package platform

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"
)

// This format is reserved for the scheduler. Normal send and forward requests
// cannot create one. The message's durable send key is the invitation event ID.
const meetingInvitationMessage = "meeting-invitation"

// deliverMeetingInvitations adds the invitees' inbox entries in the same commit
// as the meeting. The generic outbox can retry the inserts without duplicating
// anything and continues to drive the normal realtime wake-up.
func (s *Server) deliverMeetingInvitations(tx *gorm.DB, a *conversationScope, meetingID string, invitees []string) error {
	if len(invitees) == 0 {
		return nil
	}
	event, e := appendCommunicationEventTo(tx, a, eventMeetingInvitation, "", 0, "", invitees...)
	if e != nil {
		return e
	}
	if e := tx.Model(&ConnectMeetingInvitee{}).
		Where("company_id=? AND meeting_id=? AND user_id IN ? AND role=?", a.CompanyID, meetingID, invitees, "attendee").
		UpdateColumn("invitation_event_id", event.ID).Error; e != nil {
		return e
	}
	if e := tx.Exec(`INSERT INTO communication_inboxes (event_id,user_id,company_id,conversation_id,membership_epoch,recipient_epoch,read)
	 SELECT a.event_id,a.user_id,?,?,a.membership_epoch,a.recipient_epoch,false
	 FROM communication_audiences a JOIN users u ON u.id=a.user_id AND u.suspended=false WHERE a.event_id=?`,
		a.CompanyID, a.Conversation.ID, event.ID).Error; e != nil {
		return e
	}
	var recipients []string
	if e := tx.Model(&CommunicationInbox{}).Where("event_id=?", event.ID).Order("user_id").Pluck("user_id", &recipients).Error; e != nil {
		return e
	}
	for _, peer := range recipients {
		dm, e := meetingInvitationDM(tx, a, peer)
		if e != nil {
			return e
		}
		if dm == nil {
			continue
		}
		input := SendMessageInput{ClientMessageID: event.ID, Body: "Meeting invitation", Format: meetingInvitationMessage}
		if _, _, e := s.postMessage(tx, dm, outgoingMessage{Input: input, Hash: payloadHash(input)}); e != nil {
			return e
		}
	}
	return nil
}

// A meeting in a group or channel still delivers a private DM to each attendee.
// Respect the pair's existing block, archive and departure without reopening it.
func meetingInvitationDM(tx *gorm.DB, a *conversationScope, peer string) (*conversationScope, error) {
	if a.Conversation.Kind == "dm" {
		if !a.canPost() {
			return nil, nil
		}
		return a, nil
	}
	ids := []string{a.UserID, peer}
	slices.Sort(ids)
	pair := strings.Join(ids, ":")
	if tx.Dialector.Name() == "postgres" {
		if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", a.CompanyID+":"+pair).Error; e != nil {
			return nil, e
		}
	}
	var blocked int64
	if e := tx.Model(&CommunicationBlock{}).Where("company_id=? AND user_id IN ? AND blocked_user_id IN ?", a.CompanyID, ids, ids).Count(&blocked).Error; e != nil || blocked > 0 {
		return nil, e
	}
	var conversation Conversation
	e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND pair_key=?", a.CompanyID, pair).First(&conversation).Error
	if errors.Is(e, gorm.ErrRecordNotFound) {
		conversation = Conversation{ID: newID("con"), CompanyID: a.CompanyID, Title: "Direct message", Kind: "dm", PairKey: pair,
			Forwarding: "deny", Version: 1, CreatedBy: a.UserID, CreatedAt: nowString(),
			PostingPolicy: postingOpen, HistoryVisibility: historyFull, Layout: layoutChat, ForumTags: stringList{}}
		if e := insertConversation(tx, conversation, ids); e != nil {
			return nil, e
		}
	} else if e != nil {
		return nil, e
	}
	if conversation.Archived {
		return nil, nil
	}
	var active int64
	if e := tx.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id IN ? AND active=?", a.CompanyID, conversation.ID, ids, true).Count(&active).Error; e != nil || active != 2 {
		return nil, e
	}
	dm, e := conversationAccess(tx, a.UserID, a.CompanyID, conversation.ID)
	if e != nil || !dm.canPost() {
		return nil, e
	}
	return dm, nil
}

// Resolve a DM invitation against the current attendee and source room. An
// old card stays in chat when the organizer removes or re-invites an attendee,
// but the old card can no longer expose details or open the meeting.
func (s *Server) messageMeetingInvitation(w http.ResponseWriter, r *http.Request) error {
	var out meetingOccurrenceView
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if a.Conversation.Kind != "dm" || a.Blocked || !a.Joined {
			return missing()
		}
		message, e := scopedMessage(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if message.Removed || message.Format != meetingInvitationMessage {
			return missing()
		}
		var meeting ConnectMeeting
		result := tx.Table("connect_meetings m").Select("m.*").
			Joins("JOIN connect_meeting_invitees mi ON mi.company_id=m.company_id AND mi.meeting_id=m.id AND mi.role=?", "attendee").
			Joins("JOIN conversation_members dm ON dm.company_id=m.company_id AND dm.conversation_id=? AND dm.user_id=mi.user_id AND dm.active=?", a.Conversation.ID, true).
			Where("m.company_id=? AND m.organizer_id=? AND mi.invitation_event_id=? AND (?=m.organizer_id OR ?=mi.user_id)",
				a.CompanyID, message.SenderID, message.ClientMessageID, a.UserID, a.UserID).
			Limit(1).Scan(&meeting)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return missing()
		}
		source, e := conversationAccess(tx, a.UserID, a.CompanyID, meeting.ConversationID)
		if e != nil {
			var api *apiError
			if errors.As(e, &api) {
				return missing()
			}
			return e
		}
		if !source.can(roomCall) {
			return missing()
		}
		var occurrence ConnectMeetingOccurrence
		rows := tx.Where("company_id=? AND meeting_id=?", a.CompanyID, meeting.ID)
		result = rows.Session(&gorm.Session{}).Where("state=? AND end_at>?", meetingScheduled, s.meetingNow()).
			Order("start_at,id").Limit(1).Find(&occurrence)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			result = rows.Where("state<>?", meetingRemoved).Order("start_at DESC,id").Limit(1).Find(&occurrence)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				return missing()
			}
		}
		out = occurrenceView(occurrence, nil)
		out.Title, out.OrganizerID, out.MeetingState = meeting.Title, meeting.OrganizerID, meeting.State
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, http.StatusOK, out)
}

// currentMeetingInvitations joins the current attendee record to its nearest
// usable occurrence. Removing an attendee invalidates the invitation. An old
// invitation does not reopen if the organizer later invites them again.
func currentMeetingInvitations(tx *gorm.DB, now time.Time) *gorm.DB {
	return tx.Table("connect_meeting_invitees mi").
		Joins("JOIN connect_meetings m ON m.company_id=mi.company_id AND m.id=mi.meeting_id AND m.state=?", meetingScheduled).
		Joins("JOIN connect_meeting_occurrences o ON o.company_id=m.company_id AND o.meeting_id=m.id AND o.state=? AND o.end_at>?", meetingScheduled, now).
		Where("mi.role=?", "attendee")
}

func meetingInvitationCurrent(tx *gorm.DB, companyID, eventID, userID string, now time.Time) (meetingReminderTarget, bool, error) {
	var target meetingReminderTarget
	result := currentMeetingInvitations(tx, now).
		Select("m.id AS meeting_id, o.id AS occurrence_id").
		Where("mi.company_id=? AND mi.invitation_event_id=? AND mi.user_id=?", companyID, eventID, userID).
		Order("o.start_at,o.id").Limit(1).Scan(&target)
	return target, result.RowsAffected > 0, result.Error
}
