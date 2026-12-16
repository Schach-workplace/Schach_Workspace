package platform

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
