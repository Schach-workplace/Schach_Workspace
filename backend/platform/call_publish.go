package platform

import (
	"time"

	"gorm.io/gorm"
)

// T032: which media sources a join grant may publish. The list goes into the
// LiveKit token (canPublishSources), so the media server refuses any other
// track even from a modified client, and into the token answer, so clients
// only offer controls the grant allows. It is decided inside the join-token
// transaction, after the room access check (fail closed).

const (
	callSourceMicrophone       = "microphone"
	callSourceCamera           = "camera"
	callSourceScreenShare      = "screen_share"
	callSourceScreenShareAudio = "screen_share_audio"
)

// callMayShareScreen is the room policy for screen sharing: a participant who
// may take part in the call may share, except in an announcement channel,
// where only moderators may (T020 rule). Today this equals the join rule
// (announcement calls are moderator-only); later tasks (huddles, stage) can
// narrow it here without touching the token code.
func callMayShareScreen(a *conversationScope) bool {
	if a == nil || !a.can(roomCall) {
		return false
	}
	if a.Conversation.PostingPolicy == postingAnnouncement {
		return a.canManage()
	}
	return true
}

// callPublishSources lists the sources of a join grant: the microphone always,
// the camera in a video call, and the screen (with its audio) in a video call
// when the room policy allows sharing.
func callPublishSources(kind string, a *conversationScope) []string {
	sources := []string{callSourceMicrophone}
	if kind != "video" {
		return sources
	}
	sources = append(sources, callSourceCamera)
	if callMayShareScreen(a) {
		sources = append(sources, callSourceScreenShare, callSourceScreenShareAudio)
	}
	return sources
}

// tokenPublishSources is what a join token lets its holder publish at the
// provider. It reads the claims as LiveKit does: canPublish is allowed unless
// it is false, and a missing or empty source list means every source.
// (T043's token check, brought in with T039.)
func tokenPublishSources(claims liveKitClaims) []string {
	if claims.Video["canPublish"] == false {
		return []string{}
	}
	out := []string{}
	list, _ := claims.Video["canPublishSources"].([]any)
	for _, raw := range list {
		source, _ := raw.(string)
		out = append(out, source) // an unreadable entry is in no allowed list
	}
	if len(out) == 0 {
		return []string{callSourceMicrophone, callSourceCamera, callSourceScreenShare, callSourceScreenShareAudio}
	}
	return out
}

func sourcesWithin(sources, allowed []string) bool {
	for _, source := range sources {
		if !in(source, allowed...) {
			return false
		}
	}
	return true
}

// callTokenOutdated refuses a valid token whose publish rights exceed what its
// holder may publish now. The client takes a fresh token and rejoins.
func callTokenOutdated() error {
	return &apiError{403, "call_token_outdated", "Your permissions in this call changed. Join again.", nil}
}

// requeueCallPermission runs when a member grant's transport opens. The
// provider answers not_found for a participant who is not connected yet, and
// that counts as done, so a permission change decided before this connection
// may never have reached it. The current rights are queued again when such a
// change exists for the grant, or when the token carries other rights than the
// person has now.
func requeueCallPermission(tx *gorm.DB, claims liveKitClaims, grant CommunicationCallGrant, now time.Time) error {
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND id=?", grant.CompanyID, grant.CallID).Error; e != nil {
		return e
	}
	scope, e := conversationAccess(tx, grant.UserID, grant.CompanyID, grant.ConversationID)
	if e != nil {
		return e
	}
	sources, e := callGrantSources(tx, scope, call, grant.UserID)
	if e != nil {
		return e
	}
	if e := restartStageDeadline(tx, claims, call, grant.UserID, grant.Identity, sources, now); e != nil {
		return e
	}
	return requeueProviderPermission(tx, claims, call.ID, grant.CompanyID, grant.Identity, sources, now)
}

// requeueGuestCallPermission is requeueCallPermission for a guest grant.
func requeueGuestCallPermission(tx *gorm.DB, claims liveKitClaims, grant ConnectMeetingGuestGrant, now time.Time) error {
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND id=?", grant.CompanyID, grant.CallID).Error; e != nil {
		return e
	}
	sources, e := guestGrantSources(tx, call, grant.GuestID)
	if e != nil {
		return e
	}
	return requeueProviderPermission(tx, claims, call.ID, grant.CompanyID, grant.Identity, sources, now)
}

// requeueProviderPermission queues sources for identity in room: the call's
// id for the main room, or a breakout room's id (T042), which the provider
// operation runner maps to its provider room.
func requeueProviderPermission(tx *gorm.DB, claims liveKitClaims, room, companyID, identity string, sources []string, now time.Time) error {
	var earlier []ConnectMeetingProviderOp
	if e := tx.Where("call_id=? AND identity=?", room, identity).Limit(1).Find(&earlier).Error; e != nil {
		return e
	}
	held := tokenPublishSources(claims)
	if len(earlier) == 0 && sourcesWithin(held, sources) && sourcesWithin(sources, held) {
		return nil
	}
	return enqueueProviderOp(tx, companyID, room, identity, providerOpUpdate, sources, now)
}

// restartStageDeadline (T043) runs before requeueProviderPermission for a
// member grant on a stage. A permission the provider had confirmed is asked
// again, so its stageDemotionGrace starts again. One the provider never
// confirmed keeps its deadline: reconnecting must not postpone the end of a
// demoted speaker's connection (review I2).
func restartStageDeadline(tx *gorm.DB, claims liveKitClaims, call CommunicationCall, userID, identity string, sources []string, now time.Time) error {
	if !call.Stage {
		return nil
	}
	var earlier []ConnectMeetingProviderOp
	if e := tx.Where("call_id=? AND identity=?", call.ID, identity).Limit(1).Find(&earlier).Error; e != nil {
		return e
	}
	held := tokenPublishSources(claims)
	if len(earlier) == 0 && sourcesWithin(held, sources) && sourcesWithin(sources, held) {
		return nil // nothing is queued
	}
	if len(earlier) == 1 && !earlier[0].Done {
		return nil
	}
	return tx.Model(&ConnectStageParticipant{}).Where("call_id=? AND user_id=?", call.ID, userID).UpdateColumn("unconfirmed_since", now).Error
}
