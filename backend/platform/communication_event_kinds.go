package platform

// Canonical Connect event kinds (Connect 2.0 T010.01). The client registry is
// shared/communication/events.ts; TestCommunicationEventKindsMatchSharedRegistry
// keeps both lists and every emitted literal in step.
// 5: call_recording_changed (T044).
// 6: call_captions_changed (T045).
// 7: meeting_invitation.
const communicationEventSchemaVersion = 7

const (
	eventMessageCreated          = "message_created"
	eventMessageEdited           = "message_edited"
	eventMessageRemoved          = "message_removed"
	eventContentExpired          = "content_expired"
	eventReactionChanged         = "reaction_changed"
	eventPinsChanged             = "pins_changed"
	eventRecordCreated           = "record_created"
	eventRecordRevised           = "record_revised"
	eventRecordResponse          = "record_response"
	eventRequestPublished        = "request_published"
	eventMembershipChanged       = "membership_changed"
	eventPolicyChanged           = "policy_changed"
	eventCallStarted             = "call_started"
	eventCallEnded               = "call_ended"
	eventCallMissed              = "call_missed"
	eventWorkLinked              = "work_linked"
	eventWorkActionsDeclared     = "work_actions_declared"
	eventExpenseLinked           = "expense_linked"
	eventSelectedContentExported = "selected_content_exported"
	// T028: call control kinds. They wake clients (hints) and are replayable,
	// but they are not notifications: no inbox row, push or unread count.
	eventCallStateChanged      = "call_state_changed"
	eventCallInvitationChanged = "call_invitation_changed"
	// T036: a meeting series or occurrence changed (no push), and one
	// occurrence reminder addressed to its invitees.
	eventMeetingUpdated    = "meeting_updated"
	eventMeetingReminder   = "meeting_reminder"
	eventMeetingInvitation = "meeting_invitation"
	// T038: someone waits in a meeting's lobby; addressed to the host only.
	eventMeetingLobby = "meeting_lobby"
	// T034: a huddle or voice room roster, session or definition changed
	// (room audience). Control only, like the T028 kinds: sessions ring nobody.
	eventCallSessionChanged = "call_session_changed"
	// T043: a stage request, invitation or question changed. Person-scoped:
	// only the moderators and the person concerned are woken.
	eventCallStageChanged = "call_stage_changed"
	// T044: eventCallRecordingChanged (call_recording.go), a control kind.
)

var communicationEventKinds = []string{
	eventMessageCreated, eventMessageEdited, eventMessageRemoved, eventContentExpired,
	eventReactionChanged, eventPinsChanged,
	eventRecordCreated, eventRecordRevised, eventRecordResponse, eventRequestPublished,
	eventMembershipChanged, eventPolicyChanged,
	eventCallStarted, eventCallEnded, eventCallMissed,
	eventWorkLinked, eventWorkActionsDeclared, eventExpenseLinked, eventSelectedContentExported,
	eventCallStateChanged, eventCallInvitationChanged,
	eventMeetingUpdated, eventMeetingReminder, eventMeetingInvitation, eventMeetingLobby,
	eventCallSessionChanged, eventCallStageChanged, eventCallRecordingChanged,
	eventCallCaptionsChanged,
}

// communicationEventControlOnly lists kinds that only drive client state
// (realtime hints and replay) and never become inbox rows or pushes.
func communicationEventControlOnly(kind string) bool {
	return in(kind, eventCallStateChanged, eventCallInvitationChanged, eventCallSessionChanged, eventCallStageChanged, eventCallRecordingChanged, eventCallCaptionsChanged)
}

// communicationEventInvalidatesIntelligence lists kinds whose source content
// changed, so derived intelligence for the conversation must be invalidated.
func communicationEventInvalidatesIntelligence(kind string) bool {
	return in(kind, eventMessageEdited, eventMessageRemoved, eventContentExpired, eventRecordRevised, eventRecordResponse, eventMembershipChanged, eventPolicyChanged)
}

// communicationEventPurgesIntelligence lists kinds after which previously
// derived intelligence must not be retained at all.
func communicationEventPurgesIntelligence(kind string) bool {
	return in(kind, eventMessageRemoved, eventContentExpired, eventMembershipChanged, eventPolicyChanged)
}
