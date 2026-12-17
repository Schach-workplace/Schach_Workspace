package platform

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T051 fix round 1 (I1): reviewing a change that deletes content.
//
// A preview answers with the counts and a confirmation. The confirmation is
// signed by the server and says who reviewed what, when, which numbers they
// saw, and under which state: the company policy, the room overrides and the
// active holds, which together decide what is deleted. It works for ten
// minutes.
//
// Every commit counts again, under the locks that fence that state. It goes
// through only when the confirmation matches all of it and no content type
// would lose more than was shown. Otherwise it is refused with the new
// numbers and a new confirmation, and nothing changes.
//
// The recount uses the moment of the preview as "now": content that merely
// reaches the reviewed age in those ten minutes is the policy at work, not a
// different change (a busy company could otherwise never confirm).

const retentionReviewTTL = 10 * time.Minute

// retentionReview describes one change under review.
type retentionReview struct {
	// Subject identifies the change: its scope and every proposed value.
	Subject string
	// State fingerprints what else decides the deletion.
	State string
	// Shortens: some retention gets shorter, so the change needs a
	// confirmation even when nothing is old enough yet. Always: every
	// change of this kind needs one (releasing a hold).
	Shortens, Always bool
	Count            func(now time.Time) ([]retentionImpact, error)
	// Extra is added to the answer (version, before and after, holds).
	Extra map[string]any
}

type retentionConfirmation struct {
	Subject string           `json:"s"`
	State   string           `json:"f"`
	Actor   string           `json:"a"`
	Company string           `json:"c"`
	At      int64            `json:"t"` // Unix milliseconds
	Shown   map[string]int64 `json:"n"`
}

// connectSecret derives a key for one purpose from the server's secret,
// which is the same on every replica (required in production).
func (s *Server) connectSecret(purpose string) []byte {
	mac := hmac.New(sha256.New, s.replayKey)
	mac.Write([]byte("schach connect " + purpose))
	return mac.Sum(nil)
}

func (s *Server) signRetentionReview(c retentionConfirmation) (string, error) {
	raw, e := json.Marshal(c)
	if e != nil {
		return "", e
	}
	mac := hmac.New(sha256.New, s.connectSecret("retention review v1"))
	mac.Write(raw)
	return base64.RawURLEncoding.EncodeToString(raw) + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

func (s *Server) openRetentionReview(token string) (retentionConfirmation, bool) {
	var c retentionConfirmation
	if len(token) > 4096 {
		return c, false
	}
	body, sum, found := strings.Cut(token, ".")
	raw, e1 := base64.RawURLEncoding.DecodeString(body)
	given, e2 := base64.RawURLEncoding.DecodeString(sum)
	if !found || e1 != nil || e2 != nil {
		return c, false
	}
	mac := hmac.New(sha256.New, s.connectSecret("retention review v1"))
	mac.Write(raw)
	if !hmac.Equal(given, mac.Sum(nil)) {
		return c, false
	}
	return c, json.Unmarshal(raw, &c) == nil
}

// retentionRefusal is a 409 that carries the new numbers.
type retentionRefusal struct{ effect map[string]any }

func (r *retentionRefusal) Error() string { return retentionConfirmationRequired().Error() }
func (r *retentionRefusal) Unwrap() error { return retentionConfirmationRequired() }

// retentionEffect counts now and issues the confirmation for these numbers.
func (s *Server) retentionEffect(a *conversationScope, review retentionReview, now time.Time) (map[string]any, error) {
	impact, e := review.Count(now)
	if e != nil {
		return nil, e
	}
	shown, total := map[string]int64{}, int64(0)
	for _, line := range impact {
		shown[line.Kind] = line.Count
		total += line.Count
	}
	token, e := s.signRetentionReview(retentionConfirmation{Subject: review.Subject, State: review.State, Actor: a.UserID, Company: a.CompanyID, At: now.UnixMilli(), Shown: shown})
	if e != nil {
		return nil, e
	}
	out := map[string]any{"impact": impact, "total": total, "requiresConfirmation": review.Always || review.Shortens || total > 0, "confirmation": token, "confirmBefore": now.Add(retentionReviewTTL).UTC()}
	for k, v := range review.Extra {
		out[k] = v
	}
	return out, nil
}

// confirmRetention decides a commit. The caller holds the locks that fence
// review.State. It returns nil, or a refusal with the new numbers.
func (s *Server) confirmRetention(a *conversationScope, review retentionReview, given string, now time.Time) error {
	if given != "" {
		c, valid := s.openRetentionReview(given)
		at := time.UnixMilli(c.At)
		if valid && c.Subject == review.Subject && c.State == review.State && c.Actor == a.UserID && c.Company == a.CompanyID &&
			!now.Before(at) && now.Sub(at) < retentionReviewTTL {
			impact, e := review.Count(at)
			if e != nil {
				return e
			}
			within := true
			for _, line := range impact {
				within = within && line.Count <= c.Shown[line.Kind]
			}
			if within {
				return nil
			}
		}
	}
	effect, e := s.retentionEffect(a, review, now)
	if e != nil {
		return e
	}
	if given == "" && effect["requiresConfirmation"] == false {
		return nil // nothing to review: nothing is deleted
	}
	return &retentionRefusal{effect}
}

// retentionStateFor fingerprints what decides deletion beyond the proposed
// values: the company policy version, the versions of the room overrides and
// the active holds. conversationID limits both to one room (with the
// company-wide holds); "" covers the company.
func retentionStateFor(tx *gorm.DB, companyID, conversationID string) (string, error) {
	p, e := companyPolicy(tx, companyID)
	if e != nil {
		return "", e
	}
	sum := sha256.New()
	write := func(v ...any) {
		raw, _ := json.Marshal(v)
		sum.Write(raw)
		sum.Write([]byte{'\n'})
	}
	write("policy", p.Version)
	rooms := tx.Model(&ConnectRoomPolicy{}).Select("conversation_id", "version").Where("company_id=?", companyID)
	holds := tx.Model(&ConnectRetentionHold{}).Where("company_id=? AND released_at IS NULL", companyID)
	if conversationID != "" {
		rooms = rooms.Where("conversation_id=?", conversationID)
		holds = holds.Where("conversation_id IN ?", []string{"", conversationID})
	}
	var policies []ConnectRoomPolicy
	if e := rooms.Order("conversation_id").Find(&policies).Error; e != nil {
		return "", e
	}
	for _, r := range policies {
		write("room", r.ConversationID, r.Version)
	}
	var ids []string
	if e := holds.Order("id").Pluck("id", &ids).Error; e != nil {
		return "", e
	}
	write("holds", ids)
	return hex.EncodeToString(sum.Sum(nil)), nil
}

// companyReview is the review of a company policy change.
func (s *Server) companyReview(tx *gorm.DB, from, to ConnectCompanyPolicy) (retentionReview, error) {
	changes, e := s.companyRetentionChanges(tx, from, to)
	if e != nil {
		return retentionReview{}, e
	}
	state, e := retentionStateFor(tx, from.CompanyID, "")
	if e != nil {
		return retentionReview{}, e
	}
	shortens := false
	for _, c := range changes {
		shortens = shortens || c.shortens()
	}
	return retentionReview{
		Subject:  payloadHash([]any{"company", from.CompanyID, to.MessageRetentionDays, to.FileRetentionDays, to.RecordingRetentionDays, to.FilesManaged}),
		State:    state,
		Shortens: shortens,
		Count: func(now time.Time) ([]retentionImpact, error) {
			return s.retentionImpactOf(tx, from.CompanyID, changes, now)
		},
		Extra: map[string]any{"version": from.Version, "before": changes[0].from, "after": changes[0].to},
	}, nil
}

// roomReview is the review of one room's change.
func (s *Server) roomReview(tx *gorm.DB, company ConnectCompanyPolicy, from, to ConnectRoomPolicy) (retentionReview, error) {
	state, e := retentionStateFor(tx, from.CompanyID, from.ConversationID)
	if e != nil {
		return retentionReview{}, e
	}
	change := retentionChange{rooms: []string{from.ConversationID}, from: s.resolveRetention(company, from), to: s.resolveRetention(company, to)}
	return retentionReview{
		Subject:  payloadHash([]any{"room", from.CompanyID, from.ConversationID, to.MessageRetentionDays, to.FileRetentionDays, to.RecordingRetentionDays, to.FilesManaged}),
		State:    state,
		Shortens: change.shortens(),
		Count: func(now time.Time) ([]retentionImpact, error) {
			return s.retentionImpactOf(tx, from.CompanyID, []retentionChange{change}, now)
		},
		Extra: map[string]any{"version": from.Version, "before": change.from, "after": change.to},
	}, nil
}

// releaseReview is the review of releasing a hold. It names the other active
// holds that cover part of the same content, and how much of the expired
// content they still keep.
func (s *Server) releaseReview(tx *gorm.DB, a *conversationScope, hold ConnectRetentionHold) (retentionReview, error) {
	state, e := retentionStateFor(tx, hold.CompanyID, hold.ConversationID)
	if e != nil {
		return retentionReview{}, e
	}
	var others []ConnectRetentionHold
	q := tx.Where("company_id=? AND released_at IS NULL AND id<>?", hold.CompanyID, hold.ID)
	if hold.ConversationID != "" {
		q = q.Where("conversation_id IN ?", []string{"", hold.ConversationID})
	}
	if hold.Kind != "" {
		q = q.Where("kind IN ?", []string{"", hold.Kind})
	}
	if hold.ItemID != "" {
		q = q.Where("item_id IN ?", []string{"", hold.ItemID})
	}
	if e := q.Order("placed_at,id").Limit(policyListLimit).Find(&others).Error; e != nil {
		return retentionReview{}, e
	}
	still := []map[string]any{}
	for _, other := range others {
		view, e := s.holdView(tx, a, other, s.retentionLabels())
		if e != nil {
			return retentionReview{}, e
		}
		still = append(still, view)
	}
	kept, e := s.holdImpact(tx, hold, time.Now(), true)
	if e != nil {
		return retentionReview{}, e
	}
	return retentionReview{
		Subject: payloadHash([]any{"release", hold.CompanyID, hold.ID}),
		State:   state,
		Always:  true,
		Count:   func(now time.Time) ([]retentionImpact, error) { return s.holdImpact(tx, hold, now, false) },
		Extra:   map[string]any{"stillHeldBy": still, "stillHeld": impactTotal(kept)},
	}, nil
}

func (s *Server) retentionLabels() map[string]string {
	out := map[string]string{}
	for _, src := range s.retentionKinds() {
		out[src.Kind] = src.Label
	}
	return out
}
