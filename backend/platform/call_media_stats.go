package platform

import (
	"context"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// T029.04: join timing and WebRTC statistics, reported through the T028
// participant report path (POST /calls/{call}/participant, sequenced per
// reservation). Two kinds of facts are kept apart from T028's lifecycle:
//
//   - first_audio_decoded / first_video_decoded: the device decoded the first
//     remote audio samples / video frame (inbound-rtp totalSamplesReceived /
//     framesDecoded), as opposed to T028's first_audio/first_video, which
//     only mean a remote track was subscribed. Recorded once per reservation
//     in communication_call_media and in the participant history; they never
//     change the participant state.
//   - stats: a bounded sample from RTCPeerConnection.getStats() of a closed
//     field set (selected candidate type and protocol, round trip, jitter,
//     loss, bitrate, frame rate and height, concealment, connection quality)
//     plus client-measured join durations. No address, port, candidate id,
//     SSRC, track id or SDP is accepted: the request decoder rejects unknown
//     fields. Samples are rate-limited per reservation and kept 30 days.
//
// Neither is exposed through the call view; they are operator evidence (E012,
// E014: "WebRTC stats", "ICE candidate stats, first media time").

const (
	callStatsMinInterval = 5 * time.Second
	callStatsMaxSamples  = 240
	callStatsRetention   = 30 * 24 * time.Hour
	callJoinMaxMs        = 600000
)

// CommunicationCallMedia is the per-person media summary of the current
// reservation.
type CommunicationCallMedia struct {
	CallID              string `gorm:"primaryKey;size:80"`
	UserID              string `gorm:"primaryKey;size:80"`
	CompanyID           string `gorm:"size:80;not null"`
	ReservationID       string `gorm:"size:80;not null;default:''"`
	FirstAudioDecodedAt *time.Time
	FirstVideoDecodedAt *time.Time
	SignalingMs         *int64 `gorm:"column:signaling_ms"`
	MediaActiveMs       *int64 `gorm:"column:media_active_ms"`
	FirstAudioMs        *int64 `gorm:"column:first_audio_ms"`
	FirstVideoMs        *int64 `gorm:"column:first_video_ms"`
	CandidateType       string `gorm:"size:10;not null;default:''"`
	Protocol            string `gorm:"size:10;not null;default:''"`
	RelayProtocol       string `gorm:"size:10;not null;default:''"`
	StatsAt             *time.Time
	StatsCount          int64     `gorm:"not null;default:0"`
	UpdatedAt           time.Time `gorm:"not null"`
}

func (CommunicationCallMedia) TableName() string { return "communication_call_media" }

// CommunicationCallStat is one bounded stats sample.
type CommunicationCallStat struct {
	ID                string    `gorm:"primaryKey;size:80"`
	CompanyID         string    `gorm:"size:80;not null"`
	CallID            string    `gorm:"size:80;not null;index:communication_call_stats_call,priority:1"`
	UserID            string    `gorm:"size:80;not null"`
	ReservationID     string    `gorm:"size:80;not null;default:''"`
	Kind              string    `gorm:"size:10;not null"`
	CandidateType     string    `gorm:"size:10;not null;default:''"`
	Protocol          string    `gorm:"size:10;not null;default:''"`
	RelayProtocol     string    `gorm:"size:10;not null;default:''"`
	Quality           string    `gorm:"size:10;not null;default:''"`
	RTTMs             *int64    `gorm:"column:rtt_ms"`
	JitterMs          *int64    `gorm:"column:jitter_ms"`
	LossPermille      *int64    `gorm:"column:loss_permille"`
	InKbps            *int64    `gorm:"column:in_kbps"`
	OutKbps           *int64    `gorm:"column:out_kbps"`
	FrameRate         *int64    `gorm:"column:frame_rate"`
	FrameHeight       *int64    `gorm:"column:frame_height"`
	ConcealedPermille *int64    `gorm:"column:concealed_permille"`
	SignalingMs       *int64    `gorm:"column:signaling_ms"`
	MediaActiveMs     *int64    `gorm:"column:media_active_ms"`
	FirstAudioMs      *int64    `gorm:"column:first_audio_ms"`
	FirstVideoMs      *int64    `gorm:"column:first_video_ms"`
	CreatedAt         time.Time `gorm:"not null;index:communication_call_stats_call,priority:2;index:communication_call_stats_created"`
}

// callStatsInput is the closed sample vocabulary. Every field is optional
// except kind; values outside their range are rejected, not capped.
type callStatsInput struct {
	Kind              string `json:"kind"`
	CandidateType     string `json:"candidateType"`
	Protocol          string `json:"protocol"`
	RelayProtocol     string `json:"relayProtocol"`
	Quality           string `json:"quality"`
	RTTMs             *int64 `json:"rttMs"`
	JitterMs          *int64 `json:"jitterMs"`
	LossPermille      *int64 `json:"lossPermille"`
	InKbps            *int64 `json:"inKbps"`
	OutKbps           *int64 `json:"outKbps"`
	FrameRate         *int64 `json:"frameRate"`
	FrameHeight       *int64 `json:"frameHeight"`
	ConcealedPermille *int64 `json:"concealedPermille"`
	SignalingMs       *int64 `json:"signalingMs"`
	MediaActiveMs     *int64 `json:"mediaActiveMs"`
	FirstAudioMs      *int64 `json:"firstAudioMs"`
	FirstVideoMs      *int64 `json:"firstVideoMs"`
}

var callMediaReportEvents = []string{"first_audio_decoded", "first_video_decoded", "stats"}

func (x callStatsInput) valid() bool {
	if !in(x.Kind, "join", "interval", "final") || !in(x.CandidateType, "", "host", "srflx", "prflx", "relay") ||
		!in(x.Protocol, "", "udp", "tcp") || !in(x.RelayProtocol, "", "udp", "tcp", "tls") ||
		!in(x.Quality, "", "excellent", "good", "poor", "lost", "unknown") {
		return false
	}
	if x.RelayProtocol != "" && x.CandidateType != "relay" {
		return false
	}
	bounded := []struct {
		v   *int64
		max int64
	}{{x.RTTMs, 60000}, {x.JitterMs, 60000}, {x.LossPermille, 1000}, {x.InKbps, 100000}, {x.OutKbps, 100000},
		{x.FrameRate, 240}, {x.FrameHeight, 4320}, {x.ConcealedPermille, 1000},
		{x.SignalingMs, callJoinMaxMs}, {x.MediaActiveMs, callJoinMaxMs}, {x.FirstAudioMs, callJoinMaxMs}, {x.FirstVideoMs, callJoinMaxMs}}
	for _, b := range bounded {
		if b.v != nil && (*b.v < 0 || *b.v > b.max) {
			return false
		}
	}
	return true
}

// callMediaRow loads (or starts) the summary of the participant's current
// reservation; a new reservation starts a new summary.
func callMediaRow(tx *gorm.DB, p CommunicationCallParticipant, now time.Time) (CommunicationCallMedia, error) {
	var m CommunicationCallMedia
	e := lockCommunicationRow(tx, "UPDATE").Where("call_id=? AND user_id=?", p.CallID, p.UserID).Limit(1).Find(&m).Error
	if e != nil {
		return m, e
	}
	if m.CallID == "" || m.ReservationID != p.ReservationID {
		m = CommunicationCallMedia{CallID: p.CallID, UserID: p.UserID, CompanyID: p.CompanyID, ReservationID: p.ReservationID, UpdatedAt: now}
	}
	return m, nil
}

// applyCallMediaReport records a decoded first frame or a stats sample for
// the reserving device. It returns (applied, throttled).
func applyCallMediaReport(tx *gorm.DB, p *CommunicationCallParticipant, event string, stats *callStatsInput, now time.Time) (bool, bool, error) {
	// Media can only be decoded or measured once signaling has started.
	if !in(p.State, participantConnecting, participantMediaActive, participantReconnecting) {
		return false, false, nil
	}
	m, e := callMediaRow(tx, *p, now)
	if e != nil {
		return false, false, e
	}
	m.UpdatedAt = now
	switch event {
	case "first_audio_decoded", "first_video_decoded":
		field := &m.FirstAudioDecodedAt
		if event == "first_video_decoded" {
			field = &m.FirstVideoDecodedAt
		}
		if *field != nil {
			return false, false, nil
		}
		*field = &now
		if e := tx.Save(&m).Error; e != nil {
			return false, false, e
		}
		return true, false, participantHistory(tx, *p, event, p.State, "", "client", now)
	case "stats":
		if m.StatsCount >= callStatsMaxSamples || (m.StatsAt != nil && now.Sub(*m.StatsAt) < callStatsMinInterval) {
			return false, true, nil
		}
		row := CommunicationCallStat{ID: newID("cstat"), CompanyID: p.CompanyID, CallID: p.CallID, UserID: p.UserID, ReservationID: p.ReservationID,
			Kind: stats.Kind, CandidateType: stats.CandidateType, Protocol: stats.Protocol, RelayProtocol: stats.RelayProtocol, Quality: stats.Quality,
			RTTMs: stats.RTTMs, JitterMs: stats.JitterMs, LossPermille: stats.LossPermille, InKbps: stats.InKbps, OutKbps: stats.OutKbps,
			FrameRate: stats.FrameRate, FrameHeight: stats.FrameHeight, ConcealedPermille: stats.ConcealedPermille,
			SignalingMs: stats.SignalingMs, MediaActiveMs: stats.MediaActiveMs, FirstAudioMs: stats.FirstAudioMs, FirstVideoMs: stats.FirstVideoMs, CreatedAt: now}
		if e := tx.Create(&row).Error; e != nil {
			return false, false, e
		}
		if stats.CandidateType != "" {
			m.CandidateType, m.Protocol, m.RelayProtocol = stats.CandidateType, stats.Protocol, stats.RelayProtocol
		}
		// Join durations are kept from the first sample that carries them.
		for _, pair := range []struct {
			dst **int64
			src *int64
		}{{&m.SignalingMs, stats.SignalingMs}, {&m.MediaActiveMs, stats.MediaActiveMs},
			{&m.FirstAudioMs, stats.FirstAudioMs}, {&m.FirstVideoMs, stats.FirstVideoMs}} {
			if *pair.dst == nil && pair.src != nil {
				v := *pair.src
				*pair.dst = &v
			}
		}
		m.StatsAt = &now
		m.StatsCount++
		return true, false, tx.Save(&m).Error
	}
	return false, false, nil
}

// failCallForConnectivity ends a call that never connected as failed /
// connectivity_failed (QA-029-02: an actionable failure, never a false
// "connected" or a silent cancel) when the reporting device could not reach
// media and nobody else can carry the call: always in a direct call, and in
// a group once nobody else is present. A call that was connected once is
// left to the normal leave and reconnect handling.
func failCallForConnectivity(tx *gorm.DB, a *conversationScope, call *CommunicationCall, p CommunicationCallParticipant, event, reason string, now time.Time) (bool, error) {
	if event != "left" || reason != "connectivity_failed" || call.ConnectedAt != nil || !in(callPhase(*call), callPhaseRinging, callPhaseConnecting) {
		return false, nil
	}
	if a.Conversation.Kind != "dm" {
		var rows []CommunicationCallParticipant
		if e := tx.Where("call_id=? AND user_id<>?", call.ID, p.UserID).Find(&rows).Error; e != nil {
			return false, e
		}
		for _, other := range rows {
			if other.DeviceID != "" && participantPresent(other, now) {
				return false, nil
			}
		}
	}
	before := callPhase(*call)
	done, e := finishCall(tx, a, call, callPhaseFailed, "connectivity_failed", "client", now)
	if e != nil || !done {
		return done, e
	}
	return true, connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_failed", map[string]any{"phase": before}, map[string]any{"phase": callPhaseFailed, "reason": "connectivity_failed"})
}

// RunCallStatsRetention deletes stats samples older than the retention
// window in bounded batches. It returns the number of rows deleted.
func (s *Server) RunCallStatsRetention(ctx context.Context, now time.Time) (int, error) {
	cutoff := now.Add(-callStatsRetention)
	total := 0
	for ctx.Err() == nil {
		var ids []string
		if e := s.db.WithContext(ctx).Model(&CommunicationCallStat{}).Where("created_at < ?", cutoff).Order("created_at").Limit(500).Pluck("id", &ids).Error; e != nil {
			return total, e
		}
		if len(ids) == 0 {
			return total, nil
		}
		res := s.db.WithContext(ctx).Where("id IN ?", ids).Delete(&CommunicationCallStat{})
		if res.Error != nil {
			return total, res.Error
		}
		total += int(res.RowsAffected)
		if len(ids) < 500 {
			return total, nil
		}
	}
	return total, ctx.Err()
}

// callStatsThrottled is the unlocked pre-check for a stats report: with the
// same access, device and reservation checks as the locked report, it tells
// whether the sample would be throttled (minimum interval or per-reservation
// cap). A throttled sample is acknowledged without taking the call row lock
// or advancing the report sequence; anything else (including a duplicate)
// goes through the locked path, which decides again.
func (s *Server) callStatsThrottled(r *http.Request, call *CommunicationCall, deviceID, reservationID string, seq int64) (bool, CommunicationCallParticipant, error) {
	var p CommunicationCallParticipant
	throttled := false
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := tx.First(call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		if call.State != "active" || callPhaseTerminal(callPhase(*call)) {
			return callEnded()
		}
		if _, e := callDevice(tx, a, deviceID); e != nil {
			return e
		}
		if e := tx.First(&p, "call_id=? AND user_id=?", call.ID, a.UserID).Error; e != nil {
			return staleReservation()
		}
		if p.DeviceID != deviceID || p.ReservationID != reservationID || p.ReservationEpoch != a.Epoch {
			return staleReservation()
		}
		if seq <= p.ReportSeq || !in(p.State, participantConnecting, participantMediaActive, participantReconnecting) {
			return nil
		}
		var m CommunicationCallMedia
		if e := tx.Where("call_id=? AND user_id=?", call.ID, a.UserID).Limit(1).Find(&m).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		throttled = m.CallID != "" && m.ReservationID == p.ReservationID &&
			(m.StatsCount >= callStatsMaxSamples || (m.StatsAt != nil && now.Sub(*m.StatsAt) < callStatsMinInterval))
		return nil
	})
	return throttled, p, e
}
