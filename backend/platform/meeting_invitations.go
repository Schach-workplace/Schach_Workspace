package platform

import (
	"time"

	"gorm.io/gorm"
)

// deliverMeetingInvitations adds the invitees' inbox entries in the same commit
// as the meeting. The generic outbox can retry the inserts without duplicating
// anything and continues to drive the normal realtime wake-up.
func deliverMeetingInvitations(tx *gorm.DB, a *conversationScope, meetingID string, invitees []string) error {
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
	return tx.Exec(`INSERT INTO communication_inboxes (event_id,user_id,company_id,conversation_id,membership_epoch,recipient_epoch,read)
	 SELECT a.event_id,a.user_id,?,?,a.membership_epoch,a.recipient_epoch,false
	 FROM communication_audiences a JOIN users u ON u.id=a.user_id AND u.suspended=false WHERE a.event_id=?`,
		a.CompanyID, a.Conversation.ID, event.ID).Error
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
