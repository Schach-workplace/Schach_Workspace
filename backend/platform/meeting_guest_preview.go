package platform

import (
	"database/sql"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// guestPreviewPollMs is how often a page may ask again while the meeting is
// not open yet, locked or full.
const guestPreviewPollMs = 60000

const (
	guestPreviewOpen     = "open"
	guestPreviewTooEarly = "too_early"
	guestPreviewLocked   = "locked"
	guestPreviewFull     = "full"
)

// guestPreviewView is what a link shows before the person enters: no ids, no
// e-mail address, no description and no room.
type guestPreviewView struct {
	Meeting struct {
		Title         string    `json:"title"`
		OrganizerName string    `json:"organizerName"`
		CompanyName   string    `json:"companyName"`
		TimeZone      string    `json:"timeZone"`
		LocalStart    string    `json:"localStart"`
		StartAt       time.Time `json:"startAt"`
		EndAt         time.Time `json:"endAt"`
	} `json:"meeting"`
	State       string    `json:"state"`
	OpensAt     time.Time `json:"opensAt"`
	PollAfterMs int       `json:"pollAfterMs"`
}

// previewGuestLink: POST /api/meeting-guest/preview {token}. It reads the
// meeting of a usable link. It takes no use, makes no guest and writes
// nothing. Every link that redeemGuestLink answers with invite_unavailable
// gets the same answer here.
func (s *Server) previewGuestLink(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Token string `json:"token"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !s.guestCalls.take("preview:" + s.clientAddress(r)) {
		return tooManyAttempts()
	}
	hash, ok := parseMeetingGuestToken(guestInvitePrefix, input.Token)
	if !ok {
		return guestLinkUnavailable()
	}
	var options []*sql.TxOptions
	if s.db.Dialector.Name() == "postgres" {
		options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	}
	now := time.Now().UTC()
	out := guestPreviewView{State: guestPreviewOpen, PollAfterMs: guestPreviewPollMs}
	if e := s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var link ConnectMeetingGuestLink
		if e := tx.Where("token_hash=?", hash).Limit(1).Find(&link).Error; e != nil {
			return e
		}
		if link.ID == "" {
			return guestLinkUnavailable()
		}
		var m ConnectMeeting
		if e := tx.First(&m, "company_id=? AND id=?", link.CompanyID, link.MeetingID).Error; e != nil {
			return e
		}
		var o ConnectMeetingOccurrence
		if e := tx.First(&o, "company_id=? AND meeting_id=? AND id=?", link.CompanyID, link.MeetingID, link.OccurrenceID).Error; e != nil {
			return e
		}
		if reason, e := guestLinkRefusal(tx, link, m, o, now); e != nil {
			return e
		} else if reason != "" {
			return guestLinkUnavailable()
		}
		var organizer User
		if e := tx.Select("id", "name").Where("id=?", m.OrganizerID).Limit(1).Find(&organizer).Error; e != nil {
			return e
		}
		var company Company
		if e := tx.Where("id=?", m.CompanyID).Limit(1).Find(&company).Error; e != nil {
			return e
		}
		v := &out.Meeting
		v.Title, v.OrganizerName, v.CompanyName = m.Title, organizer.Name, company.Name
		v.TimeZone, v.LocalStart, v.StartAt, v.EndAt = o.TimeZone, o.LocalStart, o.StartAt, o.EndAt
		out.OpensAt = o.StartAt.Add(-meetingJoinLead)
		if now.Before(out.OpensAt) {
			out.State = guestPreviewTooEarly
			return nil
		}
		lobby, e := loadMeetingLobby(tx, m, o)
		if e != nil {
			return e
		}
		if lobby.Locked {
			out.State = guestPreviewLocked
			return nil
		}
		full, e := guestLobbyFull(tx, o.CompanyID, o.ID)
		if full {
			out.State = guestPreviewFull
		}
		return e
	}, options...); e != nil {
		return e
	}
	return respond(w, 200, out)
}
