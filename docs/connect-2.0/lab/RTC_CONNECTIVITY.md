# Call media routes: direct UDP/TCP and TURN/TLS (T029.01)

How a call's audio and video reach LiveKit, how to configure the relay for networks that block them, and how to prove each route in the lab (QA-029-01, QA-029-02, E014). Nothing here contains a secret: keys, TURN secrets and certificates live only in the ignored files named below.

## Routes, in the order WebRTC tries them

| Route | Port | Needed when | Configured in |
|---|---|---|---|
| Direct UDP | 7882/udp to LiveKit | normal networks (best latency) | `deploy/livekit.yaml` `rtc.udp_port` |
| Direct TCP | 7881/tcp to LiveKit | UDP blocked, other ports open | `rtc.tcp_port` |
| TURN over UDP | 3478/udp to the relay | symmetric NAT, LiveKit ports blocked | TURN (option A or B) |
| TURN over TLS | 443/tcp to the relay | only HTTPS leaves the network (proxies, captive or corporate Wi-Fi, some carriers) | TURN (option A or B) |

Signalling always goes through the app over HTTPS 443 (`/api/companies/{cid}/calls/{id}/transport`); LiveKit 7880 stays private.

## Local calls across a LAN

When LiveKit runs in Docker, include `deploy/compose.livekit-lan.yaml` after the LiveKit Compose file and set `LIVEKIT_LAN_IP` to the host IPv4 address used by the other test device. The overlay sets LiveKit's advertised IPv4 address and keeps the Docker network candidates available for internal clients such as Egress. With the standard ports, also set `LIVEKIT_MEDIA_BIND_IP` to that same address so Docker publishes TCP 7881 and UDP 7882 on the LAN. For custom media ports, publish the ports configured in LiveKit on the LAN address.

A browser can receive the invitation and see a participant while its media connection is still pending. In a two-device test, confirm the selected ICE pair uses the host's LAN address in `chrome://webrtc-internals`. Keep the call open for more than 30 seconds and verify that both browsers continue receiving media. A test that selects `127.0.0.1` only verifies the host's own browser.

## Choose one relay

**Option A: LiveKit embedded TURN.** Uncomment the `turn:` block in `deploy/livekit.yaml` (from [`deploy/livekit.example.yaml`](../../../deploy/livekit.example.yaml)): its own DNS name, `tls_port: 443`, `udp_port: 3478`, certificate files outside git. LiveKit announces the relay in its join response with its own credentials. Leave every `CALL_TURN_*` variable unset, otherwise the app's list replaces LiveKit's.

**Option B: external TURN (coturn).** Start from [`deploy/coturn.example.conf`](../../../deploy/coturn.example.conf) (TURN REST API secret, TLS on 443, relay peers limited to the LiveKit host). Set on the app:

| Variable | Rule (the server refuses to start otherwise) |
|---|---|
| `CALL_TURN_URLS` | Comma list of `turn:`/`turns:` URIs, at most 8, no credentials or paths, `?transport=udp\|tcp` only; IPv6 addresses in brackets (`turns:[2001:db8::1]:443`). Must contain a TCP or TLS route; in production (`ENVIRONMENT=production`) a `turns:` route |
| `CALL_TURN_SHARED_SECRET` | The relay's `static-auth-secret`, at least 32 characters. Required with, and only with, `CALL_TURN_URLS` |
| `CALL_TURN_CREDENTIAL_TTL_SECONDS` | 3600–86400, default 43200 (12 h). Bounds how long a relayed call can last (see below) |
| `CALL_STUN_URLS` | Optional `stun:`/`stuns:` URIs, only together with `CALL_TURN_URLS` (on its own it would replace LiveKit's servers, including its relay) |
| `CALL_ICE_TRANSPORT_POLICY` | `all` (default) or `relay` (needs TURN). `relay` is for proving the relay in the lab, not for production |
| `CALL_MEDIA_DYNACAST`, `CALL_MEDIA_CODEC_PREFERENCE` | `true` or `false` (default). Not relay settings: gated media features, delivered with every grant. Keep `false` until L029-COMPAT passes |

With option B the join grant (`POST /calls/{call}/token`) answers with an `rtc` block:

```json
{"rtc": {"iceServers": [{"urls": ["stun:…"]}, {"urls": ["turn:…?transport=udp", "turns:…:443?transport=tcp"], "username": "<expiry>:<grant id>", "credential": "<HMAC>"}], "iceTransportPolicy": "all", "relayExpiresAt": "…", "media": {"dynacast": false, "codecPreference": false}}}
```

- The credential is minted inside the join-token transaction, after the call access check and the answer reservation (T028). A person without the room `call` permission gets 404 and no credential.
- The username names only the opaque grant id, never the person or device. The credential is never logged or audited; issuance is audited as `connect_call_relay_issued` (grant, device, expiry, policy, route count).
- A credential cannot be revoked once issued. It expires after its lifetime; the relay can only reach the LiveKit host (`allowed-peer-ip`), and LiveKit itself still requires the grant fenced by the gateway (T015/T028), so a leaked credential never reaches media. `user-quota` (and optionally `max-bps`) in the coturn example limit what it can allocate meanwhile.
- **Lifetime**: the relay re-checks the credential on every allocation refresh (about every 10 minutes), and the LiveKit clients cannot hand new ICE servers to a live peer connection, so the lifetime bounds a relayed call. It is long on purpose (12 h default, 1–24 h). A longer call needs a full rejoin, which fetches a new grant and new credentials (the reconnect path, T033).
- Clients apply the grant's servers only when they include a relay; otherwise (no option B, or an older server) they keep LiveKit's own servers. Older clients ignore the block.

### Same host as the HTTPS proxy

Caddy already holds 443 on the lab host. TURN/TLS on 443 therefore needs a second IP address (or a second host) with its own DNS name. On a single-IP lab, run TURN/TLS on 5349 and record that the "only 443 open" variant was not covered.

## Ports to open (in addition to the T005 table in [README.md](README.md#3-second-machine-and-network-ports-t005))

| Port | Proto | Purpose | Check |
|---|---|---|---|
| 3478 | UDP | TURN | `turnutils_uclient -u <user> -w <credential> -p 3478 turn.example.com` with a credential from a real grant |
| 443 (relay IP) | TCP/TLS | TURN over TLS | `openssl s_client -connect turn.example.com:443` shows the relay certificate |
| 49160–49200 | UDP | relay allocations (coturn `min-port`/`max-port`) | only from the relay to LiveKit |

## Client behaviour (T029.02–.04)

- **Prejoin** (web `callPrejoin.ts`, native `callPrejoin.ts`, shared `evaluatePrejoin`): secure origin and media API (web), microphone permission (blocks), no microphone listed once permission is granted (web, blocks), camera permission or presence (a video call joins audio only and says so), known-offline (blocks). Run before `/answer` and `/token`, so a blocked device never takes the reservation from the person's other devices.
- **Adaptive media** (shared `callRoomOptions`): adaptive stream on; LiveKit's default simulcast, VP8 and backup codec rule; RED and DTX for audio, audio sent with high and video with low network priority, 720p capture on web and 540p on phones. Dynacast and the iOS H.264 preference only when the server sets `CALL_MEDIA_DYNACAST` / `CALL_MEDIA_CODEC_PREFERENCE` (off by default, gated by L029-COMPAT). **Audio first**: the camera is published after the microphone (or 4 s after the signal connection); a camera that cannot start is tried once more after 2 s. On a weak own link remote video is capped (poor: low layer; lost: paused) and comes back one step per quality report.
- **Status**: "Connected" only after remote media arrived; a media transport that does not connect (LiveKit connection error, or 30 s without a connected transport) shows an actionable message, reports `left`/`connectivity_failed`, disconnects the room and stays on screen until Leave. A direct call that never connected then ends as `failed`/`connectivity_failed` (a group call once nobody else is present).
- **Stats** (shared `summarizeStats`, `startCallMedia`): first decoded audio (`totalSamplesReceived > 0`) and video (`framesDecoded > 0`) are reported once as `first_audio_decoded`/`first_video_decoded` (polled every 1 s for the first 15 s after the media transport connects, then every 2–4 s, only for kinds not decoded yet; the value means "decoded by t", ≤ 1 s resolution within the first 15 s); a `join` sample (route class, RTT, jitter, loss, bitrate, frame rate and height, concealment, quality, join durations) follows, then one sample per 15 s. The server keeps at most one per 5 s and 240 per reservation, 30 days.

## Lab procedure (pending, not run)

Record build SHA, migration version, LiveKit and coturn versions, device, OS, network.

1. **Direct UDP**: two devices on the lab LAN; in `chrome://webrtc-internals` the selected pair is `udp` `host`/`srflx`; the server row (`communication_call_media`) shows `candidate_type` `host`/`srflx`, `protocol` `udp`.
2. **Direct TCP**: block UDP from one client (`iptables -A OUTPUT -p udp -j DROP` on a Linux laptop, or a firewall rule); the call connects with `protocol` `tcp`.
3. **TURN/TLS (QA-029-01, E014 step 1–2)**: block everything but TCP 443 from one client (or set `CALL_ICE_TRANSPORT_POLICY=relay`); the call connects, `candidate_type` `relay`, `relay_protocol` `tls`; the tone and moving marker are heard/seen both ways (`first_audio_decoded_at`, `first_video_decoded_at` set for both people).
4. **Mobile data**: repeat 3 from a phone on cellular.
5. **No relay (QA-029-02)**: same restriction as 3 with TURN not configured; the client shows "this network seems to block calls…", never "Connected"; the call ends `failed`/`connectivity_failed` (DM); `connect_call_failed` is audited.
6. **Relay outlives the credential**: `CALL_TURN_CREDENTIAL_TTL_SECONDS=3600` and `CALL_ICE_TRANSPORT_POLICY=relay`; keep a two-way call up for 75 minutes. Record whether media continues past 60 minutes or LiveKit reconnects and the call resumes with a new grant, and the length of any gap.
7. **L029-COMPAT** (gate for `CALL_MEDIA_DYNACAST` and `CALL_MEDIA_CODEC_PREFERENCE`): run the E012 nine-direction matrix (web Chrome/Firefox/Safari, Android, iOS; each pair both ways) once with both flags off and once with the flag under test on. Pass: two-way decoded video within 5 s of join for every pair (`first_video_decoded_at` set for both), a forced weak link (`poor`, then recovery) switches layers without a frozen picture, a late joiner and a leaver do not stop the publisher's other layers, and with the codec preference on, iOS publishes H.264 and every Android/web receiver decodes it (`framesDecoded` rising). Only then set the flag to `true`.
8. Attach the stats rows (`SELECT kind, candidate_type, protocol, relay_protocol, rtt_ms, loss_permille, in_kbps, first_audio_ms, first_video_ms FROM communication_call_stats WHERE call_id=…`), the webrtc-internals dump with addresses redacted, and screenshots.
