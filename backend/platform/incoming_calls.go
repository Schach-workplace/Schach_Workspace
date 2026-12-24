package platform

import (
	"net/http"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const callRingWindow = time.Minute

type CommunicationCallDecline struct {
	CallID string `gorm:"primaryKey;size:80"`
	UserID string `gorm:"primaryKey;size:80"`
}

func callRingRemaining(call CommunicationCall, now time.Time) time.Duration {
	created, err := time.Parse(time.RFC3339Nano, call.CreatedAt)
	if err != nil {
		return 0
	}
	return created.Add(callRingWindow).Sub(now)
}

// A call can ring only for a current participant who was in its audience
// when it started and who has not answered or declined on another device.
func incomingCallEligible(tx *gorm.DB, a *conversationScope, call CommunicationCall, now time.Time) (bool, error) {
	if call.State != "active" || call.CreatedBy == a.UserID || !a.can(roomCall) ||
		a.Epoch == 0 || callRingRemaining(call, now) <= 0 {
		return false, nil
	}
	// A meeting can take over a running conversation call; stop offering its
	// old incoming prompt once access is controlled by the meeting lobby.
	if _, meeting, e := meetingCallBinding(tx, call.CompanyID, call.ID); e != nil || meeting {
		return false, e
	}
	var count int64
	err := tx.Table("communication_events e").
		Joins("JOIN communication_audiences ca ON ca.event_id=e.id AND ca.user_id=?", a.UserID).
		Joins("JOIN memberships m ON m.company_id=e.company_id AND m.user_id=ca.user_id AND m.active=true AND m.access_epoch=ca.membership_epoch").
		Where("e.company_id=? AND e.conversation_id=? AND e.call_id=? AND e.kind='call_started' AND ca.recipient_epoch=?", a.CompanyID, a.Conversation.ID, call.ID, a.Epoch).
		Where("NOT EXISTS (SELECT 1 FROM communication_call_declines d WHERE d.call_id=e.call_id AND d.user_id=ca.user_id)").
		Where("NOT EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.call_id=e.call_id AND g.user_id=ca.user_id AND g.joined_at IS NOT NULL)").
		// T028: once the person answered on any device (or declined, left or
		// missed it), none of their devices rings for this call any more.
		Where("NOT EXISTS (SELECT 1 FROM communication_call_participants p WHERE p.call_id=e.call_id AND p.user_id=ca.user_id AND p.state NOT IN ?)", []string{participantInvited, participantRinging}).
		Count(&count).Error
	return count > 0, err
}

func (s *Server) incomingCalls(w http.ResponseWriter, r *http.Request) error {
	type incomingCall struct {
		CommunicationCall
		CallerName       string `json:"callerName"`
		ConversationName string `json:"conversationName,omitempty"`
	}
	rows := []incomingCall{}
	now := time.Now().UTC()
	viewer, rung := "", []string{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, company *conversationScope) error {
		if company.Role == "viewer" {
			return nil
		}
		viewer = company.UserID
		if e := company.loadCompanyDirectory(tx); e != nil {
			return e
		}
		var calls []CommunicationCall
		err := tx.Table("communication_calls c").Select("c.*").
			Joins("JOIN conversation_members cm ON cm.company_id=c.company_id AND cm.conversation_id=c.conversation_id AND cm.user_id=? AND cm.active=true", company.UserID).
			Where("c.company_id=? AND c.state='active' AND c.created_at>? AND c.created_by<>?", company.CompanyID, now.Add(-callRingWindow).Format(time.RFC3339Nano), company.UserID).
			Order("c.created_at DESC,c.id").Limit(20).Find(&calls).Error
		if err != nil {
			return err
		}
		for _, call := range calls {
			if !company.activeCompanyUsers[call.CreatedBy] || company.companyUsers[call.CreatedBy].Suspended {
				continue
			}
			a, e := conversationAccess(tx, company.UserID, company.CompanyID, call.ConversationID)
			if e != nil {
				if _, ok := e.(*apiError); ok {
					continue
				}
				return e
			}
			eligible, e := incomingCallEligible(tx, a, call, now)
			if e != nil {
				return e
			}
			if eligible {
				row := incomingCall{CommunicationCall: call, CallerName: company.companyUsers[call.CreatedBy].Name}
				if a.Conversation.Kind != "dm" {
					row.ConversationName = a.Conversation.Title
				}
				rows = append(rows, row)
				rung = append(rung, call.ID)
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	// Every app asks here before it shows a call, so this is the moment the
	// person's phone shows it (M8-T15).
	s.markCallsRung(r.Context(), viewer, rung, now)
	return respond(w, 200, map[string]any{"calls": rows})
}

func (s *Server) declineCall(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		// Not eligible covers a decline after answering on another device, a
		// repeated decline and a call that stopped ringing: all no-ops.
		eligible, e := incomingCallEligible(tx, a, call, now)
		if e != nil {
			return e
		}
		if !eligible {
			return nil
		}
		if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&CommunicationCallDecline{CallID: call.ID, UserID: a.UserID}).Error; e != nil {
			return e
		}
		// T028: the decline is a participant state with history.
		p := CommunicationCallParticipant{CallID: call.ID, UserID: a.UserID, CompanyID: a.CompanyID, ConversationID: call.ConversationID, CreatedAt: now, UpdatedAt: now}
		if e := tx.First(&p, "call_id=? AND user_id=?", call.ID, a.UserID).Error; e == gorm.ErrRecordNotFound {
			p.State, p.Reason, p.Version = participantDeclined, "declined", 1
			if e := tx.Create(&p).Error; e != nil {
				return e
			}
			if e := participantHistory(tx, p, participantDeclined, "", "declined", "server", now); e != nil {
				return e
			}
		} else if e != nil {
			return e
		} else if _, e := moveParticipant(tx, &p, participantDeclined, "", "declined", "server", now); e != nil {
			return e
		}
		// A decline ends a direct call, but never a meeting held in that room.
		_, meeting, e := meetingCallBinding(tx, call.CompanyID, call.ID)
		if e != nil {
			return e
		}
		ends := a.Conversation.Kind == "dm" && !meeting
		if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_declined", map[string]any{"phase": callPhase(call)}, map[string]any{"declined": true, "endsCall": ends}); e != nil {
			return e
		}
		if !ends {
			// Group declines are local; only the decliner's other devices hear
			// it (and stop ringing).
			return appendCommunicationEventFor(tx, a, eventCallInvitationChanged, call.ID, a.UserID)
		}
		_, e = finishCall(tx, a, &call, callPhaseDeclined, "declined", "server", now)
		return e
	})
	if e != nil {
		return e
	}
	return ok(w, call.ID)
}
