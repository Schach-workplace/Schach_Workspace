# T044 recording API contract (for client work)

Shared module (already committed, do not edit): `shared/communication/callRecording.ts`
(types `CallRecordingView`, `CallRecordingStatus`, helpers `recordingBanner`,
`recordingNeedsConsent`, `recordingActive`, `isRecordingConsentRequired`,
`recordingDaysLeft`, `recordingStateLabel`, `readRecording`, `recordingPaths`,
constants `CALL_RECORDING_EVENT_KIND = "call_recording_changed"`,
`RECORDING_CONSENT_REQUIRED`). Shared test vectors:
`shared/communication/callRecording.cases.ts` exporting
`registerCallRecordingCases(it, expect, implementation)` (wire it in a test like
`frontend/src/communication/callLifecycle.test.ts` / `mobile/src/callLifecycle.test.ts`).

The event kind `call_recording_changed` was added to `COMMUNICATION_EVENT_KINDS`
and `CALL_EVENT_KINDS` in `shared/communication/events.ts`: it is a room event
with a `callId`, control-only (no inbox/push). Clients that already refetch the
call on call events should also refetch the recording status.

## Routes (all JSON, session cookie auth like the other call routes)

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/companies/{cid}/calls/{call}/recording` | – | `{ recording: CallRecordingView \| null, canRecord: boolean, available: boolean }` |
| POST | `/api/companies/{cid}/calls/{call}/recording` | `{ retryKey: string }` | `{ recording }` (host only) |
| POST | `/api/companies/{cid}/calls/{call}/recording/consent` | `{ recordingId, decision: "granted" \| "declined" }` | `{ recording }` |
| POST | `/api/companies/{cid}/calls/{call}/recording/stop` | `{ recordingId }` | `{ recording }` (host only) |
| GET | `/api/companies/{cid}/conversations/{id}/recordings` | – | `{ recordings: CallRecordingView[] }` (only recordings the viewer may see: host or consented participant) |
| GET | `/api/companies/{cid}/recordings/{rid}/play` | – | the media bytes (`video/mp4` or `audio/mp4`), Range supported, `Cache-Control: private, no-store`. Use it as the `src` of a `<video>`/`<audio>` element (same-origin cookie) on web; on mobile use the existing authenticated media playback approach (see `mobile/src/RecordingVideoPlayer.tsx`). Never a public URL. |
| DELETE | `/api/companies/{cid}/recordings/{rid}` | – | `{ recording }` (host only; ready or failed) |

Errors: `503 recording_unavailable` (server not configured; hide/disable the
record button when `available` is false), `403 forbidden` (not host),
`409 recording_active`, `409 recording_host_absent` (host must be in the call),
`409 recording_not_active`, `410 call_ended`, `404 not_found`.

Additive fields on existing responses (older clients ignore them):
- `GET /calls/{call}` → `recording: CallRecordingView | null` (pending/running one).
- `POST /calls/{call}/token` → `recording: CallRecordingView | null`.
- `POST /calls/{call}/token` is refused with **409 `recording_consent_required`**
  while a recording is pending or running and the caller has not consented.
  The client must then GET the recording status, show the consent sheet, POST
  consent `granted`, and retry the token. If the person declines, do not join
  (tell them they cannot join while the call is recorded) and stay out.

## Product rules the UI must follow

- Record button: visible only when `canRecord` (host) and `available`; it
  starts with a fresh `retryKey`. While a recording is active the host sees
  "Stop recording" (`canStop`).
- Consent sheet: shown to anyone whose `recordingNeedsConsent(view)` is true,
  in the call AND before joining (prejoin). Two explicit buttons: "Consent to
  recording" (granted) and "Decline" (declined). Explain: nothing is recorded
  until everyone consents; declining while it is pending cancels the recording
  for everyone; declining later (withdrawing) stops it; recordings are private
  to the host and consenting participants and deleted after 90 days.
  A participant who already consented can withdraw from the banner.
- Prominent banner: `recordingBanner(view)`; tone `live` must be visually
  prominent (red dot + "Recording"), with accessible text (role="status" /
  accessibilityLiveRegion). Always visible in the call screen while non-null.
- Recordings list in the room: state label, expiry (`recordingDaysLeft`), and a
  play control only when `canPlay`. Host gets delete when `canDelete`.
- Everything additive and optional: if a response has no `recording` field,
  behave exactly as before.
