# Workspace meeting test card

**Candidate** `fix/meeting-admission` · `7ee577cc67a88e41444bf8af29969ab761a2749e`. Start only after the [test deployment](MEETING_UAT_DEPLOYMENT_GUIDE.md) owner confirms both versions. Every box starts **untested**. Use the staging site and staging app with fictional names. Keep a second host available. Use headphones when several phones share a room.

## Set up each run

1. Write down the build number, date, tester, browser or OS, device, connection (office Wi-Fi or cellular) and the number of people including the organizer. The test lead confirms the meeting limit and how much of the room LiveKit can support.
2. Use accounts A (organizer), B (second authorized host), C (member), and a different-company test account. Choose one observer to record results. Create a fresh meeting due to start now. Confirm the title, time zone, entry window, organizer and attendees. Open the meeting from a calendar entry as well as Meetings.
3. Start the room as A. Create a guest link with enough uses for the planned guests. Share it privately within the test group. Each visitor opens an independent browser profile. Never paste a guest link, cookie, real employee name, access code or password into the results.
4. Repeat the host steps on the desktop website, installed Android app and installed iOS app. Try guest entry through desktop, Android Chrome and iPhone Safari. If a link opens the browser from an app, record the handoff. Verify the guest can wait, join and leave from the browser.

### Run sheet

Count everyone including hosts. Use a fresh occurrence per row. Increase the group only when the lead confirms the previous run passed. Mark **Blocked** if people, provider capacity, permissions or signed builds are missing.

| People | Exercise | Pass condition | Desktop / mobile browser / Android / iOS |
| ---: | --- | --- | --- |
| 2 | Make a 1-to-1 member meeting, then repeat with a guest. Talk both ways. | Each side hears and sees the other. After leaving, camera and mic stop. | ___ / ___ / ___ / ___ |
| 5 | A, B, C and two guests. Approve one, decline the other. Reissue access per policy. | The correct person sees each decision. Waiting participants cannot hear the meeting. | ___ / ___ / ___ / ___ |
| 10 | Join in one countdown from the same office Wi-Fi. Admit guests in a different order. | All requests appear once, names and counts match, nobody gets stuck. | ___ / ___ / ___ / ___ |
| 15 | One organizer and fourteen guests arrive within ten seconds. Have two guests use the same display name. | Each visitor has a separate row. Every decision matches the selected person. | ___ / ___ / ___ / ___ |
| 25 | Two hosts share decisions. One changes networks while the other manages arrivals. | Pending decisions recover and participants keep their roles. | ___ / ___ / ___ / ___ |
| 50 | Mix remote and office visitors. Run a second small meeting in parallel. | Both hosts can act. Waiting lists, chat, permissions and counts stay separate. | ___ / ___ / ___ / ___ |

## Actions to check on every host surface

- [ ] **Waiting room.** Dismiss the notification. Open the meeting, find People or Who waits, scroll to the last request, close and reopen. Verify each waiting guest, company and request time. Find both people with the same name. Ask one to leave while waiting. Only the correct row disappears.
- [ ] **Rapid decisions.** Have 10–15 guests request entry together. Approve three different guests quickly before the first reply returns. Decline another two. Refresh one guest browser and reopen the host app. Each accepted decision persists. No duplicate lobby row, silent reversal or approval on the wrong person.
- [ ] **Two hosts.** Have A and B act on one request at once. Verify one outcome and a clear refresh for the other host. Transfer host control where supported. Remove B's authority during a decision and retry. The former host loses restricted controls. Confirm invite management separately from approval permissions. Record any unavailable transfer control.
- [ ] **Link limits.** Create a two-use invite, then try three independent guests. Exactly two consume uses. Open an expired link and a revoked link. Neither allows a new join. Revoke while a guest is waiting and another is connected. Verify both lose access on refresh and an old Share view cannot revive the link. Repeat with an earlier occurrence of a repeating meeting.
- [ ] **Rejoin.** Briefly disconnect during entry, reconnect in the same tab, and refresh twice. The guest keeps the current decision with one use charged. Try rejoining after explicit removal or expiry and verify the current rules. Switch company as host and try the old room. The second company sees no lobby or decisions.
- [ ] **Full room.** Have the test lead prepare a small capped room or a prefilled test room. Confirm the organizer's reserved seat. Fill to the approved limit, then try one extra approval. The host gets a clear full-room message. Free one place, then have two hosts compete for it. Exactly one new person enters. Verify the other request's visible outcome. Keep invite uses separate from available seats.
- [ ] **Media.** Deny microphone and camera, then allow each in settings. Mute and unmute. Swap camera and audio output. Start and stop a permitted screen share. Ask another participant to describe what they see and hear. Check that stopping share, removing a participant and ending the call stop the tracks. Record unsupported controls separately.
- [ ] **Connectivity.** Switch Wi-Fi to cellular and back, turn airplane mode on for ten seconds, then reconnect. Verify audio, video, device controls and the waiting list recover. Make an approval while the other host is offline. Confirm it on both devices after reconnect.
- [ ] **Mobile.** While waiting and while connected, lock the phone, return to the app, background it for a minute and reopen. Repeat during an approval and while sharing. Confirm the current status, audio route, mic/camera indicators and lobby agree with the other device. Check denied notification permission separately. Record any missing alert and whether the app was open, backgrounded or closed.
- [ ] **Finish.** End the meeting for all. Confirm the room closes, credentials cease working, device indicators stop and remote participants disappear. Verify an approved guest who never connected is distinguishable from an active participant. Historical attendance awaits [policy approval](MEETING_ATTENDANCE_POLICY_APPROVAL.md).

## Evidence and escalation

For each row record **Pass / Fail / Blocked**, UTC start and end, action, expected result, actual result, response time, device and role, sanitized screenshot reference, ticket, owner and retest date. For simultaneous joins, record how many appeared, how many needed retry, whether any use was charged twice, and decisions as seen by host and visitor. Stop testing and notify the lead immediately for cross-company visibility, unauthorized admission, duplicate use, a lost decision or an extra seat.

This card covers human experience. The engineering team runs separate synthetic 15/50/100/250/499 arrival tests. The media team separately tests LiveKit publishers, subscribers, cameras, shares, TURN, packet loss and reconnects with measured bandwidth and device load. Lobby throughput cannot certify media capacity. Do not invite 499 people for a manual run.
