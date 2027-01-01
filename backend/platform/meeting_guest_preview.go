package platform

import (
	"database/sql"
	"errors"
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
	State          string    `json:"state"`
	OpensAt        time.Time `json:"opensAt"`
	PollAfterMs    int       `json:"pollAfterMs"`
	RetrySupported bool      `json:"retrySupported"`
	SeatsFull      bool      `json:"seatsFull,omitempty"`
	// Minutes: this meeting is written down when it runs; the text is kept
	// RetentionDays days (only sent with minutes).
	Minutes       bool `json:"minutes"`
	RetentionDays int  `json:"retentionDays,omitempty"`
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
	address := s.clientAddress(r)
	if !s.guestPreviewRate.take(address) {
		return guestAttemptLimited(w, s.guestPreviewRate, address)
	}
	release, err := s.enterGuestEntry(w, r, address)
	if err != nil {
		return err
	}
	defer release()
	key := "preview:" + address
	refundLocal, ok := s.guestCalls.reserve(key)
	if !ok {
		return guestAttemptLimited(w, s.guestCalls, key)
	}
	refundShared, closeShared, err := s.sharedGuestAttempts(w, r, address, true)
	if err != nil {
		refundLocal()
		return err
	}
	defer closeShared()
	refund := func() { refundLocal(); refundShared() }
	hash, ok := parseMeetingGuestToken(guestInvitePrefix, input.Token)
	if !ok {
		return guestLinkUnavailable()
	}
	var options []*sql.TxOptions
	if s.db.Dialector.Name() == "postgres" {
		options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	}
	now := time.Now().UTC()
	out := guestPreviewView{State: guestPreviewOpen, PollAfterMs: guestPreviewPollMs, RetrySupported: true}
	if e := s.guestTransaction(r.Context(), func(tx *gorm.DB) error {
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
		names, e := readGuestMeetingNames(tx, m)
		if e != nil {
			return e
		}
		v := &out.Meeting
		v.Title, v.OrganizerName, v.CompanyName = m.Title, names.OrganizerName, names.CompanyName
		v.TimeZone, v.LocalStart, v.StartAt, v.EndAt = o.TimeZone, o.LocalStart, o.StartAt, o.EndAt
		if out.Minutes, out.RetentionDays, e = s.minutesAhead(tx, m); e != nil {
			return e
		}
		out.OpensAt = o.StartAt.Add(-meetingJoinLead)
		if now.Before(out.OpensAt) {
			out.State = guestPreviewTooEarly
			out.PollAfterMs = int(min(5*time.Minute, max(5*time.Second, time.Until(out.OpensAt))).Milliseconds())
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
		var counts struct{ Guests, Taken int64 }
		e = tx.Raw(
			"SELECT COUNT(*) AS guests, COUNT(CASE WHEN state = ? THEN 1 END) + "+
				"(SELECT COUNT(*) FROM connect_meeting_lobby_entries WHERE company_id=? AND occurrence_id=? AND state=?) AS taken "+
				"FROM connect_meeting_guests WHERE company_id=? AND occurrence_id=? AND state IN (?, ?)",
			guestAdmitted, o.CompanyID, o.ID, lobbyAdmitted, o.CompanyID, o.ID, guestWaiting, guestAdmitted,
		).Scan(&counts).Error
		if e != nil {
			return e
		}
		if counts.Guests >= maxGuestsPerOccurrence {
			out.State = guestPreviewFull
		} else {
			out.SeatsFull = counts.Taken >= int64(min(lobby.Capacity, s.callCapacity())-1)
		}
		return nil
	}, options...); e != nil {
		var api *apiError
		if !errors.As(e, &api) || api.Status >= http.StatusInternalServerError {
			refund()
		}
		return e
	}
	refund()
	return respond(w, 200, out)
}
