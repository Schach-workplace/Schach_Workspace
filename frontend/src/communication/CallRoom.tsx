import { Button } from '@/components/ui/button';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  ControlBar,
  useLocalParticipant,
  useRemoteParticipants,
  useMaybeRoomContext,
} from '@livekit/components-react';
import { RoomEvent } from 'livekit-client';
import { Building2, Hand, LayoutGrid, MessageSquare, NotebookPen, Phone, PhoneOff, Settings2, UserPlus, Users } from 'lucide-react';
import { initials } from '../../../shared/communication/callLayout';
import {
  CALL_GONE_CODES,
  bindCallLifecycleRoom,
  callReporterForConnection,
  createCallReporterLifetime,
  isTerminalCallPhase,
  type CallReportBody,
  type CallReportOptions,
  type CallReporter,
} from '../../../shared/communication/callLifecycle';
import { Modal } from '../components/UI';
import { CompanyMark } from '../components/CompanyLogo';
import { useWorkspaceCompany } from '../store';
import { ApiError, request } from '../data/api';
import { holdWebCall } from './callPresence';
import { callStatusLabel, isLocalMediaError } from '../../../shared/communication/callMedia';
import type { CallMediaSession, CallMediaState } from '../../../shared/communication/callMediaSession';
import { CallMediaMonitor, useCallRoomSetup } from './CallMedia';
import { CallDeviceControls } from '../calls/devices/CallDeviceControls';
import { CallShareControl } from '../calls/devices/CallShareControl';
import { CallStage, type CallStageSlots } from '../calls/devices/CallStage';
import { VoiceCallStage } from '../calls/stage/VoiceCallStage';
import { isSessionCall, type PushToTalkInput } from '../../../shared/communication/huddles';
import { usePushToTalk, usePushToTalkKeyboard, usePushToTalkState, webPushToTalkInputs } from './pushToTalk';
import { deviceMicrophoneSwitch, type MicrophoneRoomLike } from '../calls/devices/microphoneSwitch';
import {
  CALL_DISCONNECT_REASON,
  callDropReason,
  bindNativeCallBridge,
  callMovedAway,
  callReconnectMessage,
  createCallReconnector,
  trackCallMediaIntent,
  type CallMediaIntent,
  type CallMovedSource,
  type CallReconnectEnd,
  type CallReconnector,
  type CallRenewalBody,
  type NativeCallBridge,
} from '../../../shared/communication/callReconnect';
import { webCallBridge } from './callBridge';
import { createRejoinBudget, disconnectMayRejoin, parseCallMeeting, tokenMayPublish } from '../../../shared/communication/callPermissions';
import StagePanel, { type StageContext } from './StagePanel';
import { joinedInAnotherTab } from '../../../shared/communication/stage';
import { CallModerationBar } from './CallModerationBar';
import { moderationPaths, moderationRequest } from '../../../shared/communication/meetingModeration';
import { readRecording, recordingNeedsConsent } from '../../../shared/communication/callRecording';
import {
  CallRecordingActions,
  CallRecordingBanner,
  useCallRecording,
  type CallRecordingSupport,
} from './CallRecordingControls';
import { CallMarks } from './CallOverlay';
import './CallOverlay.css';
import { CallCaptionsActions, CallCaptionsPanel, useCallCaptions, type CallCaptionsSupport } from './CallCaptions';
import { MinutesActions, MinutesNotice, MinutesSign, minutesChange, StopMinutes } from './MeetingMinutes';
import { useMeetingMinutes, useMinutesNotice } from './useMeetingMinutes';
import { communicationRequest } from './api';
import { acquireRealtime } from './realtime';

// End refusals meaning the call is already over (missing, version moved on).
const CALL_GONE = [404, 409, 410];
import '@livekit/components-styles';
import '../styles/connect-dialogs.css';
import './DirectCall.css';
import './MeetingCall.css';
import './ConnectCall.css';
import { MeetingAdmissionPrompt } from './MeetingAdmissionPrompt';
import { MeetingRoomInvite, MeetingRoomPanel, useMeetingInvitation, type MeetingRoomTab } from './MeetingRoomPanel';
import { ConnectCallPanel, type ConnectCallTab } from './ConnectCallPanel';
import { CallMediaButtons, CallMore, type CallTool } from './CallDock';
import { CallRequestButtons, CallRequestNotices, type CallAnswer } from './CallRequests';

export interface CallSummary {
  id: string;
  conversationId?: string;
  kind: string;
  version: number;
  state: string;
  createdBy?: string;
  connectedAt?: string;
  /** T028 canonical phase and end reason (absent from older servers). */
  phase?: string;
  endReason?: string;
  /** T034: "huddle" or "voice_room" for a session that rang nobody. */
  mode?: string;
  voiceRoomId?: string;
  sessionGeneration?: number;
  threadRootId?: string;
  /** T043: a stage session; its people join muted, most as listeners. */
  stage?: boolean;
}

export interface CallConnection {
  token: string;
  url: string;
  call: CallSummary;
  canEnd?: boolean;
  /** T028: this device's answer reservation (absent from older servers). */
  participant?: { reservationId?: string; state?: string; deviceEpoch?: number };
  /** The registered device the token was issued to (set by the client). */
  deviceId?: string;
  /** T029.01: ICE routes of the join grant (absent from older servers). */
  rtc?: unknown;
  /** T029.02: the prejoin decision (set by the client). */
  prejoin?: { audioOnly: boolean; warning: string; startMuted?: boolean };
  /** T032: the sources the grant may publish (absent from older servers). */
  publish?: unknown;
  /** T039: the call's meeting and what the token may publish (parseCallMeeting). */
  meeting?: unknown;
  /** T043: names this grant in an automatic rejoin (absent from older servers). */
  grantId?: string;
  /** T044: the call's pending or running recording (absent from older servers). */
  recording?: unknown;
}

/** Whether the person's own microphone and camera are on (T042). */
export interface CallMedia {
  audio: boolean;
  video: boolean;
}

/** Reports the person's own microphone and camera state (T042: kept across a move). */
function LocalMedia({ onChange }: { onChange: (media: CallMedia) => void }) {
  const { isMicrophoneEnabled: audio, isCameraEnabled: video } = useLocalParticipant();
  useEffect(() => {
    onChange({ audio, video });
  }, [audio, video, onChange]);
  return null;
}

/**
 * Sends one participant report for the call (T028.02/.03). `keepalive`
 * asks the transport to outlive the page (a leave on tab close).
 */
export type CallReport = (callId: string, body: CallReportBody, options?: CallReportOptions) => Promise<unknown>;

/** T033: a new join grant on the same reservation (POST /calls/{call}/renew). */
export type CallRenew = (callId: string, body: CallRenewalBody) => Promise<CallConnection>;

const isGone = (e: unknown) => e instanceof ApiError && CALL_GONE_CODES.includes(e.code);

/** Binds the LiveKit room of this call to the shared lifecycle reporter. */
function LifecycleEvents({ reporter, terminate }: { reporter?: CallReporter; terminate: () => void }) {
  const room = useMaybeRoomContext();
  const termination = useRef(terminate);
  termination.current = terminate;
  useEffect(() => (room && reporter ? bindCallLifecycleRoom(room, reporter) : undefined), [room, reporter]);
  useEffect(() => {
    // A persisted page is frozen for possible reuse, not terminated. Keep its
    // reservation recoverable; the provider can still observe a disconnect.
    const gone = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      termination.current();
      void reporter?.report('left', 'app_closed', { immediate: true });
      void room?.disconnect?.().catch(() => undefined);
    };
    window.addEventListener('pagehide', gone);
    return () => window.removeEventListener('pagehide', gone);
  }, [room, reporter]);
  return null;
}

/** Remembers what this device sends, so a renewed connection sends the same (T033). */
function MediaIntent({ intent }: { intent: CallMediaIntent }) {
  const room = useMaybeRoomContext();
  useEffect(() => (room ? trackCallMediaIntent(room, intent) : undefined), [room, intent]);
  return null;
}

/**
 * The call's microphone, camera and device controls, with push-to-talk for a
 * huddle or voice room (T034.04) where the platform supports it (`inputs`
 * non-empty). One microphone control at a time (batch 2 integration of T032
 * and T034): with push-to-talk on, the hold button and Space are the
 * microphone control and LiveKit's microphone toggle is hidden; with it off,
 * the toggle is back and the microphone reopens. Both go through T032's
 * device microphone switch (the selected input).
 */
function CallControlsBar({
  video,
  compact,
  userId,
  inputs,
  onPushToTalk,
  settingsOpen,
  onSettings,
}: {
  video: boolean;
  compact: boolean;
  userId: string;
  inputs: PushToTalkInput[];
  /** Push-to-talk was turned on or off (a renewal keeps the microphone closed, T033). */
  onPushToTalk: (enabled: boolean) => void;
  settingsOpen: boolean;
  onSettings: (open: boolean) => void;
}) {
  const room = useMaybeRoomContext() as unknown as MicrophoneRoomLike | undefined;
  const microphone = useMemo(() => (room && inputs.length > 0 ? deviceMicrophoneSwitch(room) : undefined), [room, inputs.length]);
  const controller = usePushToTalk(microphone);
  const { enabled, talking } = usePushToTalkState(controller);
  usePushToTalkKeyboard(controller, inputs.includes('keyboard'));
  useEffect(() => onPushToTalk(enabled), [enabled, onPushToTalk]);
  return (
    <>
      {controller && (
        <div className="connect-ptt" role="group" aria-label="Push to talk">
          <label className="connect-hint">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => void controller.setEnabled(e.target.checked, true)}
            />{' '}
            Push to talk{inputs.includes('keyboard') ? ' (hold Space)' : ''}
          </label>
          {enabled && inputs.includes('hold_button') && (
            <Button
              type="button"
              className={`button button-small ${talking ? 'button-primary' : 'button-secondary'}`}
              aria-pressed={talking}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                void controller.press();
              }}
              onPointerUp={() => void controller.release()}
              onPointerCancel={() => void controller.release()}
              onLostPointerCapture={() => void controller.release()}
            >
              {talking ? 'Talking…' : 'Hold to talk'}
            </Button>
          )}
        </div>
      )}
      <div className="connect-call-controls">
        {compact ? <CallMediaButtons microphone={!enabled} camera={video} /> : <ControlBar
          variation="minimal"
          // Device choices are remembered per user by CallDeviceControls
          // (cleared at sign-out), not in LiveKit's unscoped localStorage.
          saveUserChoices={false}
          controls={{
            microphone: !enabled,
            camera: video,
            screenShare: false,
            chat: false,
            leave: false,
          }}
        />}
        {/* T032.01: microphone, camera and speaker choice. */}
        <CallDeviceControls userId={userId} video={video} direct={compact} open={settingsOpen} onOpen={onSettings} />
      </div>
    </>
  );
}

function RemotePresence({ onChange }: { onChange: (count: number, active: boolean) => void }) {
  const participants = useRemoteParticipants({ updateOnlyOn: [RoomEvent.ParticipantActive] });
  const count = participants.length;
  const active = participants.some((participant) => participant.isActive);
  useEffect(() => onChange(count, active), [count, active, onChange]);
  return null;
}

function CallDuration({ active, connectedAt }: { active: boolean; connectedAt?: string }) {
  const started = useRef<number | null>(null);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) return;
    const serverStart = Date.parse(connectedAt ?? '');
    const start = (started.current ??= Number.isFinite(serverStart) && serverStart <= Date.now() ? serverStart : Date.now());
    const update = () => setSeconds(Math.floor((Date.now() - start) / 1000));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [active, connectedAt]);

  if (!active) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const parts = [minutes, seconds % 60].map((value) => String(value).padStart(2, '0'));
  if (hours) parts.unshift(String(hours));
  return <span className="connect-direct-duration" role="timer" aria-label="Call duration">{parts.join(':')}</span>;
}

/**
 * The in-call screen, shared by Connect and the global incoming-call host.
 * Until someone else joins, the caller's own call is still ringing: the
 * end action is then a cancel through the existing end route (T008.02).
 */
export default function CallRoom({
  connection,
  name,
  userId,
  onClose,
  onDisconnected,
  endCall,
  report,
  renew,
  bridge,
  moved,
  company,
  conversationId,
  groupCall = false,
  rejoin,
  onReplaced,
  stageSlots,
  stage,
  startMedia,
  onMedia,
  panel,
  breakoutTools,
  meetingNotes,
  following,
  onRoomEnd,
  recording: recordingSupport,
  captions: captionsSupport,
}: {
  connection: CallConnection;
  name: string;
  userId: string;
  onClose: (result?: 'ended') => void;
  onDisconnected?: () => void;
  endCall: (call: CallSummary) => Promise<unknown>;
  report?: CallReport;
  /** T033: grant renewal after the provider session dropped. */
  renew?: CallRenew;
  /** T033: platform events (network, audio route); the browser's by default. */
  bridge?: NativeCallBridge;
  /** T033: this user's realtime call_moved frames (a handoff to another device). */
  moved?: CallMovedSource;
  /** T039: the company, for the in-call moderation bar of a meeting call. */
  company?: string;
  /** The authorized conversation behind an ordinary Connect call. */
  conversationId?: string;
  /** From the conversation kind, never the current participant count. */
  groupCall?: boolean;
  /**
   * T039/T043: a fresh token for this call when the server no longer accepts
   * the one in use (a host restricted the person, or a stage role changed,
   * after it was issued). Meeting and stage calls only; it replaces the grant
   * like a T033 renewal does. grantId names the grant it replaces (a stage
   * tab whose place another tab took is refused).
   */
  rejoin?: (grantId?: string) => Promise<CallConnection>;
  /**
   * T043: the rejoin answered with a new reservation (the old one lapsed):
   * continue with that connection. Without it such an answer leaves.
   */
  onReplaced?: (connection: CallConnection) => void;
  /** T043: what the stage panel needs; only for a stage session. */
  stage?: StageContext;
  /** T041: host controls, hands and chat on the stage of a meeting's call. */
  stageSlots?: CallStageSlots;
  /** T042: start with this microphone and camera state (after a move). */
  startMedia?: CallMedia;
  /** T042: the person's own microphone and camera state, while connected. */
  onMedia?: (media: CallMedia) => void;
  /** T042: the breakout panel, under the call. */
  panel?: ReactNode;
  breakoutTools?: ReactNode;
  meetingNotes?: { value: string; onChange: (value: string) => void };
  /** T042: a move to another room of the meeting is under way: a disconnect is no news. */
  following?: () => boolean;
  /**
   * T042: the last word before the call screen closes after a disconnect:
   * true when the connection's end was a move (the meeting screen follows
   * the person) and the screen must stay.
   */
  onRoomEnd?: (reason?: number) => boolean;
  /** T044: recording status, controls and consent (absent: as before). */
  recording?: CallRecordingSupport;
  /** T045: live captions, their consent and controls (absent: as before). */
  captions?: CallCaptionsSupport;
}) {
  const callCompany = useWorkspaceCompany(company);
  const captions = useCallCaptions(connection.call.id, userId, captionsSupport);
  const recording = useCallRecording(connection.call.id, recordingSupport, readRecording(connection.recording));
  // T028: one reporter per reservation; leaving (any way) is reported once.
  // The report callback may be a new function on every parent render; the
  // reporter (and its sequence) lives as long as the connection.
  const reportRef = useRef(report);
  reportRef.current = report;
  const canReport = !!report;
  // T033.04: the last packet loss seen in a stats sample, sent with a renewal.
  const lastLoss = useRef<number | undefined>(undefined);
  const reporter = useMemo(
    () =>
      callReporterForConnection(
        connection,
        canReport
          ? (id, body, options) => {
              if (typeof body.stats?.lossPermille === 'number') lastLoss.current = body.stats.lossPermille;
              return reportRef.current!(id, body, options);
            }
          : undefined,
        isGone,
      ),
    [connection, canReport],
  );
  // T033: the grant the room connects with; a renewal replaces it while the
  // reservation, reporter and sequence stay the same.
  const [renewed, setRenewed] = useState<{ of: CallConnection; token: string; url: string; rtc?: unknown; publish?: unknown; meeting?: unknown; grantId?: string; microphone: boolean; camera: boolean } | null>(null);
  // T042: after a move the person starts with the microphone and camera as
  // they had them (a move never unmutes anyone).
  const grant = renewed?.of === connection ? renewed : {
    ...connection,
    microphone: startMedia?.audio ?? !connection.prejoin?.startMuted,
    camera: startMedia?.video ?? false,
  };
  // T039: one moderated list (the server narrows both the same way): what the
  // grant may publish now, and the meeting the call belongs to.
  const sources = grantPublishSources(grant);
  // T043: a stage session (its people join muted, most as listeners).
  const onStage = !!connection.call.stage;
  const meeting = parseCallMeeting(grant.meeting ?? connection.meeting);
  const session = isSessionCall(connection.call);
  const connectPresentation = !session && !meeting && !stageSlots;
  const direct = connectPresentation && !groupCall;
  const meetingPresentation = !!meeting && !session;
  const compact = connectPresentation || meetingPresentation;
  const scopedConversation = conversationId ?? connection.call.conversationId;
  // Only a meeting is written down, never a plain call, a huddle or a stage of its own.
  const minutes = useMeetingMinutes(company ?? '', connection.call.id, meetingPresentation, {
    live: true, userId, conversationId: scopedConversation,
  });
  const minutesTold = useMinutesNotice([userId, company, meeting?.meetingId, meeting?.occurrenceId].join('|'), minutes.minutes);
  const [stopMinutes, setStopMinutes] = useState(false);
  const [minutesStopped, setMinutesStopped] = useState(false);
  useEffect(() => {
    if (!minutesStopped) return;
    const timer = window.setTimeout(() => setMinutesStopped(false), 6000);
    return () => window.clearTimeout(timer);
  }, [minutesStopped]);
  const [connectTab, setConnectTab] = useState<ConnectCallTab | null>(null);
  const connectPanelId = useId();
  const connectPanelTrigger = useRef<HTMLElement | null>(null);
  const [narrowConnect, setNarrowConnect] = useState(() => window.matchMedia?.('(max-width: 760px)').matches ?? false);
  useEffect(() => {
    if (!connectPresentation || !window.matchMedia) return;
    const query = window.matchMedia('(max-width: 760px)');
    const update = () => setNarrowConnect(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, [connectPresentation]);
  function closeConnectPanel() {
    setConnectTab(null);
    requestAnimationFrame(() => {
      const trigger = connectPanelTrigger.current;
      if (trigger?.getClientRects().length) trigger.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>(`[aria-controls="${connectPanelId}"]`)?.focus({ preventScroll: true });
    });
  }
  function toggleConnectPanel(tab: ConnectCallTab) {
    if (connectTab === tab) closeConnectPanel();
    else {
      connectPanelTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConnectTab(tab);
      requestAnimationFrame(() => document.getElementById(connectPanelId)?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }));
    }
  }
  const meetingInvite = useMeetingInvitation(meetingPresentation ? company : undefined, meeting?.meetingId);
  const [inviteOpen, setInviteOpen] = useState(false);
  const inviteTrigger = useRef<HTMLElement | null>(null);
  function openInvite() {
    if (!meetingInvite) return;
    inviteTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setInviteOpen(true);
  }
  const closeInvite = useCallback(() => {
    setInviteOpen(false);
    requestAnimationFrame(() => inviteTrigger.current?.focus({ preventScroll: true }));
  }, []);
  useEffect(() => {
    if (inviteOpen && !meetingInvite) closeInvite();
  }, [inviteOpen, meetingInvite, closeInvite]);
  const [meetingTab, setMeetingTab] = useState<MeetingRoomTab | null>(null);
  const meetingPanelId = useId();
  const panelTrigger = useRef<HTMLElement | null>(null);
  function closeMeetingPanel() {
    setMeetingTab(null);
    requestAnimationFrame(() => panelTrigger.current?.focus({ preventScroll: true }));
  }
  function toggleMeetingPanel(tab: MeetingRoomTab) {
    if (meetingTab === tab) closeMeetingPanel();
    else {
      panelTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setMeetingTab(tab);
      requestAnimationFrame(() => document.getElementById(meetingPanelId)?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }));
    }
  }
  const mediaIntent = useRef({ microphone: grant.microphone, camera: grant.camera }).current;
  const pushToTalkOn = useRef(false);
  const onPushToTalk = useCallback((enabled: boolean) => {
    pushToTalkOn.current = enabled;
  }, []);
  const [renewing, setRenewing] = useState(false);
  // While a renewal is on its way the room must not connect: LiveKitRoom
  // connects again on every render, and the old grant is still valid until the
  // renewal commits. The ref is read by the room's event handlers.
  const [awaitingGrant, setAwaitingGrant] = useState(false);
  const awaitingRef = useRef(false);
  const awaitGrant = useCallback((waiting: boolean) => {
    awaitingRef.current = waiting;
    setAwaitingGrant(waiting);
  }, []);
  const [reconnectEnd, setReconnectEnd] = useState<CallReconnectEnd | null>(null);
  const reconnectEndRef = useRef<CallReconnectEnd | null>(null);
  const everConnected = useRef(false);
  const closing = useRef(false);
  const freezeObserved = useRef(false);
  const frozenDrop = useRef(false);
  const resumeFrozenCall = useRef<() => void>(() => {});
  useEffect(() => {
    // LiveKit installs an unconditional freeze listener that calls disconnect.
    // Observe the event during capture, before its normal listener runs.
    const freeze = () => {
      if (document.visibilityState === 'hidden') freezeObserved.current = true;
    };
    const resume = () => resumeFrozenCall.current();
    window.addEventListener('freeze', freeze, true);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('online', resume);
    return () => {
      window.removeEventListener('freeze', freeze, true);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('online', resume);
    };
  }, []);
  const renewRef = useRef(renew);
  renewRef.current = renew;
  const onEndRef = useRef<(end: CallReconnectEnd) => void>(() => {});
  const canRenew = !!renew;
  const platform = useMemo(() => bridge ?? webCallBridge(), [bridge]);
  // Created per mount (a StrictMode remount gets a fresh one, never a
  // disposed one) and read by the room handlers through the ref.
  const reconnectorRef = useRef<CallReconnector | undefined>(undefined);
  useEffect(() => {
    awaitGrant(false);
    const reservationId = connection.participant?.reservationId;
    const deviceId = connection.deviceId;
    if (!canRenew || !deviceId || !reservationId) return undefined;
    const created = createCallReconnector<CallConnection>({
      callId: connection.call.id,
      renew: (cause) =>
        renewRef.current!(connection.call.id, {
          deviceId,
          reservationId,
          cause,
          ...(lastLoss.current === undefined ? {} : { lossPermille: lastLoss.current }),
        }),
      onGrant: (next) => {
        // The fresh connection sends what this device was sending: a muted
        // microphone stays muted, push-to-talk opens nothing by itself.
        setRenewed({
          of: connection,
          token: next.token,
          url: next.url,
          rtc: next.rtc ?? connection.rtc,
          publish: next.publish ?? connection.publish,
          meeting: next.meeting ?? connection.meeting,
          grantId: next.grantId,
          microphone: mediaIntent.microphone && !pushToTalkOn.current,
          camera: mediaIntent.camera,
        });
        awaitGrant(false);
      },
      onEnd: (end) => onEndRef.current(end),
      onDrop: () => {
        setRenewing(true);
        // The fresh connection reports media_active again after this.
        void reporter?.report('reconnecting', 'network_lost');
      },
      errorInfo: (e) => (e instanceof ApiError ? { status: e.status, code: e.code } : {}),
      bridge,
    });
    reconnectorRef.current = created;
    const unbind = bindNativeCallBridge(platform, created);
    return () => {
      unbind();
      created.dispose();
      if (reconnectorRef.current === created) reconnectorRef.current = undefined;
    };
  }, [connection, canRenew, reporter, bridge, platform, mediaIntent, awaitGrant]);
  // T033: the call moved to another of the person's devices: end quietly at
  // once instead of waiting for the provider removal and a renewal answer.
  const movedRef = useRef(moved);
  movedRef.current = moved;
  const hearsMoved = !!moved;
  useEffect(() => {
    if (!hearsMoved) return undefined;
    const own = {
      callId: connection.call.id,
      deviceId: connection.deviceId,
      deviceEpoch: connection.participant?.deviceEpoch,
    };
    return movedRef.current!((frame) => {
      if (!callMovedAway(frame, own) || closing.current) return;
      const reconnector = reconnectorRef.current;
      if (reconnector) reconnector.movedAway();
      else onEndRef.current('handed_off');
    });
  }, [connection, hearsMoved]);
  const lifetime = useRef(createCallReporterLifetime()).current;
  useEffect(() => {
    lifetime.mount(reporter);
    // Deferred in the shared lifetime so a StrictMode remount is not a leave.
    return () => lifetime.unmount(reporter);
  }, [lifetime, reporter]);
  // T039: joining again with a fresh token when the server no longer accepts
  // the one in use. One mechanism with the T033 renewal: the fresh grant
  // replaces the current one (same reservation, reporter and sequence); a few
  // times a minute at most; errors are not shown while it is under way.
  // T043: the same mechanism for a stage, whose role change ends a
  // connection the same way.
  const rejoinRef = useRef(rejoin);
  rejoinRef.current = rejoin;
  const rejoinBudget = useRef(createRejoinBudget()).current;
  const rejoiningRef = useRef(false);
  const onReplacedRef = useRef(onReplaced);
  onReplacedRef.current = onReplaced;
  const mayRejoin = () => !!rejoinRef.current && (!!meeting || onStage) && !closing.current;
  const tryRejoin = (reason?: number) => {
    if (!mayRejoin() || !disconnectMayRejoin(reason) || !rejoinBudget.take()) return false;
    rejoiningRef.current = true;
    awaitGrant(true);
    setConnected(false);
    rejoinRef.current!(grant.grantId)
      .then((next) => {
        if (closing.current) return;
        if (next.participant?.reservationId !== connection.participant?.reservationId) {
          // T043: a new reservation (the old one lapsed). Reports name the
          // reservation, and the old one is already over.
          rejoiningRef.current = false;
          awaitGrant(false);
          reporter?.stop();
          if (onReplacedRef.current) onReplacedRef.current(next);
          else {
            closing.current = true;
            onClose();
          }
          return;
        }
        setRenewed({
          of: connection,
          token: next.token,
          url: next.url,
          rtc: next.rtc ?? connection.rtc,
          publish: next.publish ?? connection.publish,
          meeting: next.meeting ?? connection.meeting,
          grantId: next.grantId,
          microphone: mediaIntent.microphone && !pushToTalkOn.current,
          camera: mediaIntent.camera,
        });
        awaitGrant(false);
      })
      .catch((e: unknown) => {
        rejoiningRef.current = false;
        awaitGrant(false);
        if (closing.current) return;
        // T043: another tab of this browser has the place. The two share
        // one reservation, so a leave reported here would end that tab's.
        if (joinedInAnotherTab(e)) reporter?.stop();
        setError(e instanceof Error ? e.message : 'The call could not be joined again.');
        leave('disconnected');
        onDisconnected?.();
      });
    return true;
  };
  const leave = (reason: 'user_left' | 'disconnected') => {
    if (closing.current) return;
    closing.current = true;
    reconnectorRef.current?.dispose();
    void reporter?.report('left', reason);
    onClose(direct && reason === 'user_left' && !reconnectEndRef.current ? 'ended' : undefined);
  };
  const closeConfirmed = (result?: 'ended') => {
    if (closing.current) return;
    closing.current = true;
    reporter?.stop();
    reconnectorRef.current?.dispose();
    if (result) onClose(result);
    else onClose();
  };
  const closeEnded = () => closeConfirmed('ended');
  const onCallConfirmed = useRef(closeConfirmed);
  onCallConfirmed.current = closeConfirmed;
  const callId = connection.call.id;
  // M8-T15.6: the last read of this call (what the person may ask for, who
  // presents). A voice call that became a video call stays one; the room and
  // its media setup keep the kind they were joined with.
  const [callRead, setCallRead] = useState<{ of: string; answer: CallAnswer } | null>(null);
  const answer = callRead?.of === callId ? callRead.answer : undefined;
  const mergeAnswer = useCallback((change: Partial<CallAnswer>) => {
    setCallRead((last) => {
      const known: CallAnswer = last?.of === callId ? last.answer : {};
      const next = { of: callId, answer: { ...known, ...change } };
      // A read that was under way during the change still says voice.
      if (known.call?.kind === 'video') next.answer.call = known.call;
      return JSON.stringify(next) === JSON.stringify(last) ? last : next;
    });
  }, [callId]);
  // Hundreds of people reading hundreds of names every 4 seconds is too much for a server
  const manyPeople = (answer?.participants?.length ?? 0) > 50;
  useEffect(() => {
    if (!company || !userId) return;
    const abort = new AbortController();
    let pending = false;
    const check = async () => {
      if (pending || abort.signal.aborted || closing.current) return;
      pending = true;
      try {
        const read = await communicationRequest<CallAnswer & { call: CallSummary }>(
          company, `/calls/${encodeURIComponent(callId)}`, { signal: abort.signal },
        );
        const { call } = read;
        if (!abort.signal.aborted && call && (isTerminalCallPhase(call.state) || isTerminalCallPhase(call.phase))) {
          onCallConfirmed.current('ended');
        } else if (!abort.signal.aborted && call) {
          mergeAnswer({
            call: { kind: call.kind }, participants: read.participants?.map(({ userId: id, state }) => ({ userId: id, state })),
            can: read.can, publish: read.publish, presenterId: read.presenterId, unmuteRequest: read.unmuteRequest,
          });
        }
      } catch (error) {
        if (!abort.signal.aborted && error instanceof ApiError) {
          // The canonical call read checks current conversation membership and
          // call permission, including for meetings and breakout rooms. Only
          // a definite access denial/end closes media here; retry otherwise.
          if ([401, 403, 404].includes(error.status)) onCallConfirmed.current();
          else if (error.status === 410) onCallConfirmed.current('ended');
        }
      } finally {
        pending = false;
      }
    };
    const realtime = acquireRealtime(company, userId);
    const remove = realtime?.connection.onHint((hint) => {
      if (hint.kind === 'refetch_required' ||
        (hint.kind === 'changed' && ['call_ended', 'call_missed', 'call_state_changed', 'call_invitation_changed'].includes(hint.eventKind ?? ''))) void check();
    });
    // Outbox hints can arrive late. The summary also covers an ended call
    // whose media room has not yet been deleted. Also check immediately on
    // return to a foregrounded/restored page, where timers may be throttled.
    const interval = window.setInterval(() => void check(), connectPresentation && !manyPeople ? 4000 : 15000);
    const visible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pageshow', visible);
    void check();
    return () => {
      abort.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pageshow', visible);
      remove?.();
      realtime?.release();
    };
  }, [connectPresentation, manyPeople, company, userId, callId, mergeAnswer]);
  onEndRef.current = (end) => {
    setRenewing(false);
    if (end === 'handed_off') {
      // A quiet end: the person continues on the other device.
      reconnectEndRef.current = end;
      reporter?.stop();
      setReconnectEnd(end);
      return;
    }
    if (connectPresentation && end === 'ended') {
      closeEnded();
      return;
    }
    // T042: a renewal refused because the person was moved to a breakout room.
    if (onRoomEnd?.()) {
      setConnected(false);
      return;
    }
    leave('disconnected');
    onDisconnected?.();
  };
  const [connected, setConnected] = useState(false);
  resumeFrozenCall.current = () => {
    if (!frozenDrop.current || closing.current || document.visibilityState !== 'visible' || navigator.onLine === false) return;
    frozenDrop.current = false;
    if (onStage && tryRejoin(undefined)) {
      setRenewing(false);
      return;
    }
    if (reconnectorRef.current?.dropped(CALL_DISCONNECT_REASON.SIGNAL_CLOSE) === 'renew') return;
    // A breakout room has its own grant rather than a main-call reservation.
    setRenewing(false);
    if (tryRejoin(undefined)) return;
    awaitGrant(false);
    leave('disconnected');
    onDisconnected?.();
  };
  // T029: media supervision; "Connected" needs remote media, and a media
  // path that never connects is an actionable failure (QA-029-02). The
  // connect options follow a renewed grant (fresh relay credentials); the
  // media monitor keeps the first grant's routes so it is not remounted.
  const media = useCallRoomSetup(connection.call.kind, grant.rtc);
  const firstMedia = useCallRoomSetup(connection.call.kind, connection.rtc);
  const mediaControl = useRef<CallMediaSession | undefined>(undefined);
  const [mediaState, setMediaState] = useState<CallMediaState>({
    connected: false,
    remoteMedia: false,
    reconnecting: false,
    failure: '',
    notice: '',
  });
  // Read by the room's events: on a slow computer they come before the next drawing.
  const mediaReconnecting = useRef(false);
  const linkLostAt = useRef<number | undefined>(undefined);
  const onMediaState = useCallback((next: CallMediaState) => {
    mediaReconnecting.current = next.reconnecting;
    linkLostAt.current = next.reconnecting ? (linkLostAt.current ?? Date.now()) : undefined;
    setMediaState(next);
  }, []);
  const failed = !!mediaState.failure;
  const failedRef = useRef(false);
  failedRef.current = failed;
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  // What was started from the menu is now on the video, so the menu leaves it free.
  const captionsId = captions.session?.id, recordingId = recording.recording?.id;
  useEffect(() => { if (captionsId) setMoreOpen(false); }, [captionsId]);
  useEffect(() => { if (recordingId) setMoreOpen(false); }, [recordingId]);
  const moreId = useId();
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The view buttons of the stage stand in the top bar
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null);
  const [exitAction, setExitAction] = useState<'leave' | 'end' | null>(null);
  const exitTrigger = useRef<HTMLElement | null>(null);
  // Someone else has been in the room at least once: no longer a ringing call.
  const [joined, setJoined] = useState(false);
  const [remoteActive, setRemoteActive] = useState(false);
  const [people, setPeople] = useState(1);
  const onRemote = useCallback((count: number, active: boolean) => {
    setPeople(count + 1);
    if (count > 0) setJoined(true);
    setRemoteActive(active);
  }, []);
  useEffect(() => holdWebCall(), []);
  const reportMedia = useRef(onMedia);
  reportMedia.current = onMedia;
  const onLocalMedia = useCallback((next: CallMedia) => reportMedia.current?.(next), []);
  const video = connection.call.kind === 'video' || (connectPresentation && answer?.call?.kind === 'video');
  // In ordinary calls and meetings, and only from a server that knows the
  // requests. A stage and a voice room have rules of their own.
  const requests = compact && company && answer?.can ? { company, answer } : undefined;
  const otherPresents = !!requests?.answer.presenterId && requests.answer.presenterId !== userId;
  // T034: a huddle or voice room session rings nobody and belongs to the
  // room: it never shows Ringing, and only the server's canEnd offers End.
  const [canEndMeeting, setCanEndMeeting] = useState(false);
  const canEnd = company && meetingPresentation
    ? canEndMeeting
    : connection.canEnd ?? (!session && !!userId && connection.call.createdBy === userId);
  const active = !reconnectEnd && !failed && !renewing && !mediaState.reconnecting &&
    (mediaState.remoteMedia || (connected && remoteActive));
  // The call's server phase prevents an unanswered-looking room being treated
  // as a fresh outgoing call after someone already accepted or rejoined.
  const cancelOutgoing = connectPresentation && !!userId && connection.call.createdBy === userId &&
    !joined && !active && !failed && !reconnectEnd && !renewing && !mediaState.reconnecting &&
    (!connection.call.phase || connection.call.phase === 'ringing');
  const ringing = connected && cancelOutgoing;
  // T043: on a stage nothing is published on join. The sources are what the
  // person may publish now (none for a listener); the server enforces it.
  const [stageSources, setStageSources] = useState<string[]>([]);
  const listening = onStage && !stageSources.includes('microphone');
  const pushToTalk = useMemo(() => (session && !onStage ? webPushToTalkInputs() : []), [session, onStage]);
  async function end() {
    if (ending) return;
    setEnding(true);
    setError('');
    try {
      if (company && meeting && meetingPresentation) {
        await request(moderationPaths.state(company, meeting.meetingId, meeting.occurrenceId), {
          method: 'POST', body: moderationRequest('end_for_all'),
        });
      } else await endCall(connection.call);
      if (connectPresentation) closeEnded();
      else {
        reporter?.stop();
        onClose();
      }
    } catch (e) {
      // Already ended, missed or declined elsewhere: the goal is met.
      if (e instanceof ApiError && CALL_GONE.includes(e.status)) {
        if (connectPresentation) closeEnded();
        else {
          reporter?.stop();
          onClose();
        }
      }
      else setError((e as Error).message);
    } finally {
      setEnding(false);
    }
  }
  const endLabel = cancelOutgoing
    ? ending
      ? 'Cancelling call…'
      : 'Cancel call'
    : meetingPresentation
      ? ending ? 'Ending meeting…' : 'End meeting for everyone'
      : ending ? 'Ending call…' : 'End call for everyone';
  const canHangUp = canEnd && !reconnectEnd && (!connectPresentation || !failed);
  const leaveLabel = reconnectEnd ? 'Close' : meetingPresentation ? 'Leave meeting' : session ? 'Leave'
    : direct && (active || joined) && !failed ? 'End call' : 'Leave call';
  const endsForEveryone = connectPresentation && canHangUp && (direct || cancelOutgoing);
  const hangUpLabel = endsForEveryone ? endLabel : leaveLabel;
  const waitingForOthers = meetingPresentation && connected && !joined && !active &&
    !failed && !renewing && !mediaState.reconnecting;
  const connectTools = connectPresentation && !!company && !!scopedConversation;
  function confirmExit(action: 'leave' | 'end') {
    exitTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setExitAction(action);
  }
  function dismissExit() {
    setExitAction(null);
    requestAnimationFrame(() => exitTrigger.current?.focus());
  }
  function requestLeave() {
    if (meetingPresentation && !reconnectEnd && !failed) confirmExit('leave');
    else if (connectPresentation && endsForEveryone) {
      if (cancelOutgoing || failed) void end();
      else confirmExit('end');
    }
    else if (connectPresentation && !reconnectEnd && !failed && (active || joined)) confirmExit('leave');
    else leave('user_left');
  }
  const status = (
    <span role="status">
      {reconnectEnd
        ? callReconnectMessage(reconnectEnd)
        : waitingForOthers ? 'Waiting for others' : callStatusLabel({
            failed,
            reconnecting: mediaState.reconnecting || renewing,
            ringing,
            remoteMedia: mediaState.remoteMedia,
            activeRoom: connected && remoteActive,
          })}
    </span>
  );
  const askStopMinutes = () => {
    setMoreOpen(false);
    setStopMinutes(true);
  };
  const closeStopMinutes = () => {
    minutes.clearProblem();
    setStopMinutes(false);
    // "More" is closed by now: the focus goes to its button
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[aria-controls="${moreId}"]`)?.focus({ preventScroll: true }));
  };
  // Another person can stop them while the question is open
  const stopAsked = stopMinutes && !!minutes.minutes && minutesChange(minutes.minutes) === 'stop';
  // The notice waits until no other dialog is open. The question of the captions is none: nobody has to answer it.
  const minutesNotice = !reconnectEnd && !exitAction && !inviteOpen && !moreOpen && !settingsOpen && !stopAsked &&
    !(recording.supported && recordingNeedsConsent(recording.recording)) ? minutesTold.notice : null;
  const callFeatures = (
    <>
      <CallRecordingActions state={recording} />
      <CallCaptionsActions state={captions} />
      <MinutesActions tools={minutes} onStop={askStopMinutes} />
    </>
  );
  const notices = (
    <>
      {!!(connection.prejoin?.warning || mediaState.notice) && !failed && (
        <p aria-live="polite" className={compact && video && mediaState.notice?.startsWith('Your connection is weak') ? 'sr-only' : 'connect-hint'}>
          {mediaState.notice || connection.prejoin?.warning}
        </p>
      )}
      {minutesStopped && minutes.minutes?.state !== 'listening' && <p role="status" className="connect-hint">Minutes stopped</p>}
      {!!(mediaState.failure || error) && (
        <p role="alert" className="connect-error">{mediaState.failure || error}</p>
      )}
    </>
  );
  const requestProps = requests && {
    ...requests, callId, userId, peerName: direct ? name : undefined, onAnswer: mergeAnswer, onError: setError,
  };
  // One presenter at a time: no share button while someone else presents. A
  // share that was taken over ends with its button.
  const share = !otherPresents && (
    <CallShareControl
      kind={video ? 'video' : connection.call.kind}
      publish={onStage ? { sources: stageSources } : requests?.answer.publish ?? (sources ? { sources } : grant.publish)}
      connected={connected && !renewing && !reconnectEnd}
      direct={compact}
    />
  );
  const controls = (
    <CallControlsBar video={video} compact={compact} userId={userId} inputs={pushToTalk} onPushToTalk={onPushToTalk}
      settingsOpen={settingsOpen} onSettings={setSettingsOpen} />
  );
  // People and chat have their own button in the row. The rest is under "More".
  const meetingTool = (tab: MeetingRoomTab, label: string, Icon: CallTool['Icon']): CallTool =>
    ({ key: tab, label, Icon, open: meetingTab === tab, controls: meetingPanelId, run: () => toggleMeetingPanel(tab) });
  const callTool = (tab: ConnectCallTab, label: string, Icon: CallTool['Icon']): CallTool =>
    ({ key: tab, label, Icon, open: connectTab === tab, controls: connectPanelId, run: () => toggleConnectPanel(tab) });
  const dockTools: CallTool[] = company && meetingPresentation
    ? [meetingTool('people', 'People', Users), meetingTool('chat', 'Meeting chat', MessageSquare)]
    : connectTools ? [callTool('people', 'People', Users), callTool('chat', 'Call chat', MessageSquare)] : [];
  const tools: CallTool[] = [
    // On a phone the row has no room for it: there it stands here (MeetingCall.css)
    ...(listening ? [] : [{ key: 'settings', label: 'Sound and camera', Icon: Settings2, run: () => setSettingsOpen(true) }]),
    ...(company && meetingPresentation ? [
      meetingTool('activity', 'Raise hand and polls', Hand),
      meetingTool('notes', 'My notes', NotebookPen),
      ...(breakoutTools ? [meetingTool('breakouts', 'Breakout rooms', LayoutGrid)] : []),
      ...(meetingInvite ? [{ key: 'invite', label: 'Invite people', Icon: UserPlus, run: openInvite }] : []),
    ] : connectTools ? [callTool('notes', 'My notes', NotebookPen)] : []),
  ];
  const compactStatus = compact && (
    <div className="connect-direct-status" data-active={active}>
      {status}
      <CallDuration active={active} connectedAt={connection.call.connectedAt} />
    </div>
  );
  const waitingAction = meetingInvite && (
    <Button className="meeting-invite-action" onClick={openInvite}>Invite people</Button>
  );
  const stageView = video ? (
    <CallStage media={mediaState} slots={stageSlots} direct={direct} meeting={meetingPresentation} connect={connectPresentation} peerName={name} waiting={waitingForOthers} waitingAction={waitingAction} bar={compact ? barSlot : undefined} />
  ) : connectPresentation ? (
    <VoiceCallStage direct={direct} peerName={name} status={compactStatus} />
  ) : (
    <div className="connect-call-audio">
      <span className="connect-call-avatar" aria-hidden="true">
        {compact ? initials(name) : <Phone size={32} />}
      </span>
      {waitingForOthers && <div className="meeting-audio-waiting"><h2>You’re the first one here.</h2><p>Others will appear here when they join.</p>{waitingAction}</div>}
      {compact && (
        <>
          {direct && <p className="connect-direct-peer">{name}</p>}
          {compactStatus}
        </>
      )}
    </div>
  );
  const minutesOn = minutes.minutes?.state === 'listening' ? minutes.minutes : undefined;
  // T044, T045: what everybody must know, the questions about it and the
  // captions. In a call they stand on the video and never make it smaller.
  const about = (
    <>
      <CallRecordingBanner state={recording} floating={compact} beside={!compact && minutesOn ? <MinutesSign minutes={minutesOn} /> : undefined} />
      {minutesNotice && (
        <MinutesNotice
          minutes={minutesNotice}
          onOk={minutesTold.noticeRead}
          onLeave={() => {
            minutesTold.noticeRead();
            requestLeave();
          }}
        />
      )}
      <CallCaptionsPanel state={captions} floating={compact} />
    </>
  );
  const over = compact && <div className="call-over">{about}</div>;
  const marks = compact && (captions.session || recording.recording || minutesOn)
    ? <CallMarks recording={recording.recording} captions={captions.session} minutes={minutesOn} /> : null;
  // LiveKitRoom connects again for a new handler, and that stops a repair of
  // the link that is under way. So it gets one function for the whole call.
  const latestError = useRef<(e: Error) => void>(() => {});
  useLayoutEffect(() => {
    latestError.current = (e) => {
      // T033: a renewed grant that cannot connect is the same drop.
      if (awaitingRef.current) return;
      // T039: no failed-join screen while joining again, nor for a token
      // the server refused as outdated (the disconnect rejoins).
      if (rejoiningRef.current || (mayRejoin() && /call_token_outdated|call_seat_lapsed/.test(e.message))) return;
      const reconnector = reconnectorRef.current;
      // A microphone or camera that cannot be opened is not a failed join.
      if (reconnector?.state === 'rejoining' && !isLocalMediaError(e)) {
        if (reconnector.dropped(CALL_DISCONNECT_REASON.JOIN_FAILURE) === 'renew') awaitGrant(true);
        return;
      }
      mediaControl.current?.connectError(e);
      setError(e.message);
    };
  });
  const onRoomError = useCallback((e: Error) => latestError.current(e), []);

  return (
    <><Modal
      open
      title={meetingPresentation ? (video ? 'Video meeting' : 'Voice meeting') : session ? (onStage ? 'Stage' : connection.call.mode === 'voice_room' ? 'Voice room' : 'Huddle') : connectPresentation && groupCall ? (video ? 'Group video call' : 'Group voice call') : video ? 'Video call' : direct ? 'Voice call' : 'Audio call'}
      description={name}
      onClose={requestLeave}
      headerLeading={compact ? (
        <span className="meeting-brand">
          {callCompany ? (
            <CompanyMark company={callCompany} className="meeting-brand-mark meeting-brand-fallback">
              {initials(callCompany.name)}
            </CompanyMark>
          ) : <span className="meeting-brand-mark meeting-brand-fallback" aria-hidden="true"><Building2 size={24} /></span>}
          <span className="meeting-brand-wordmark">{callCompany?.name || 'Workspace'}</span>
        </span>
      ) : undefined}
      headerTrailing={compact ? (
        <>
          {(video || marks) && <div className="call-head-status">{video && compactStatus}{marks}</div>}
          <div ref={setBarSlot} className="call-head-tools" />
        </>
      ) : undefined}
      onEscapeKeyDown={compact ? (event) => {
        event.preventDefault();
        if (meetingTab) closeMeetingPanel();
        if (connectTab) closeConnectPanel();
      } : undefined}
      className={[
        'connect-call-screen',
        compact && 'connect-call-compact',
        direct && 'connect-direct-call',
        direct && !video && 'connect-direct-voice',
        meetingPresentation && 'connect-meeting-call',
        connectPresentation && 'connect-conversation-call',
        connectPresentation && groupCall && 'connect-group-call',
      ].filter(Boolean).join(' ')}
      showClose={false}
    >
      {company && meetingPresentation && meeting && (
        <MeetingAdmissionPrompt
          key={`${company}:${meeting.meetingId}:${meeting.occurrenceId}`}
          company={company}
          meetingId={meeting.meetingId}
          occurrenceId={meeting.occurrenceId}
        />
      )}
      {!compact && about}
      <LiveKitRoom
        token={grant.token}
        serverUrl={grant.url}
        // A failed join disconnects the room (T029, QA-029-02); the
        // explanation stays on screen until Leave. So does a handoff (T033).
        connect={!failed && !reconnectEnd && !awaitingGrant}
        // T039: never a source the token may not publish (a muted person
        // joins muted, and LiveKit would refuse the track anyway).
        // T043: on a stage nothing is published on join, not even by a
        // speaker: the person switches the microphone on.
        audio={!onStage && grant.microphone && tokenMayPublish(sources, 'microphone')}
        // Audio first (T029.03): the camera is published by CallMediaMonitor
        // once the microphone is up. A renewal restores a camera that was on.
        video={!onStage && grant.camera && tokenMayPublish(sources, 'camera')}
        options={media.options}
        connectOptions={media.connectOptions}
        data-lk-theme="default"
        className="connect-call-room"
        onConnected={() => {
          freezeObserved.current = false;
          frozenDrop.current = false;
          setConnected(true);
          rejoiningRef.current = false;
          everConnected.current = true;
          setRenewing(false);
          reconnectorRef.current?.connected();
        }}
        onDisconnected={(given) => {
          let reason: number | undefined = given;
          // A failed join stays on screen with its explanation until Leave.
          if (failedRef.current || reconnectEndRef.current || closing.current || awaitingRef.current) return;
          if (connectPresentation && (reason === CALL_DISCONNECT_REASON.ROOM_DELETED || reason === CALL_DISCONNECT_REASON.ROOM_CLOSED)) {
            closeEnded();
            return;
          }
          // T042: the meeting screen is moving the person to another room.
          if (following?.()) {
            setConnected(false);
            return;
          }
          const frozen = freezeObserved.current && reason === CALL_DISCONNECT_REASON.CLIENT_INITIATED;
          freezeObserved.current = false;
          if (frozen && everConnected.current) {
            // This disconnect was requested by the SDK on a browser freeze,
            // rather than by the person. Do not churn grants while suspended.
            frozenDrop.current = true;
            setConnected(false);
            setRenewing(true);
            awaitGrant(true);
            void reporter?.report('reconnecting', 'network_lost');
            resumeFrozenCall.current();
            return;
          }
          // Not the person: LiveKit's own goodbye while it reconnected.
          reason = callDropReason(reason, mediaReconnecting.current);
          // T043: on a stage the token path comes first: it re-admits a
          // lapsed seat (a new reservation) and never evicts another tab of
          // this browser (rejoinOf), which a renewal of the device would.
          if (onStage && tryRejoin(reason)) return;
          // T033: after a connection, a provider drop renews the grant on
          // the same reservation instead of leaving the call.
          const reconnector = reconnectorRef.current;
          if (everConnected.current && reconnector && reconnector.dropped(reason, linkLostAt.current) === 'renew') {
            awaitGrant(true);
            return;
          }
          // T039: a token the server no longer accepts: join again, before
          // leaving.
          if (tryRejoin(reason)) return;
          // T042: the person may have been moved to another room.
          if (onRoomEnd?.(reason)) {
            setConnected(false);
            return;
          }
          leave('disconnected');
          onDisconnected?.();
        }}
        onError={onRoomError}
      >
        <CallMediaMonitor
          kind={connection.call.kind}
          // T039: a camera the grant may not publish is never switched on.
          // T043: on a stage the camera, too, waits for the person's own click.
          // T042: a camera that was off before a move stays off.
          audioOnly={onStage || !!connection.prejoin?.audioOnly || !tokenMayPublish(sources, 'camera') || startMedia?.video === false}
          rtc={firstMedia.rtc}
          reporter={reporter}
          onState={onMediaState}
          control={mediaControl}
        />
        <RoomAudioRenderer />
        <LifecycleEvents
          reporter={reporter}
          terminate={() => {
            closing.current = true;
            reconnectorRef.current?.dispose();
          }}
        />
        <MediaIntent intent={mediaIntent} />
        <RemotePresence onChange={onRemote} />
        {/* T039: the person's own moderation state and "Unmute me". */}
        {company && meeting && (
          <CallModerationBar company={company} userId={userId} meetingId={meeting.meetingId} occurrenceId={meeting.occurrenceId} onEndPermission={setCanEndMeeting} />
        )}
        {connected && onMedia && <LocalMedia onChange={onLocalMedia} />}
        {company && meeting && meetingPresentation ? (
          <div className="meeting-room-workspace">
            <div className="connect-direct-stage meeting-room-main">{stageView}{panel}{over}</div>
            <MeetingRoomPanel id={meetingPanelId} company={company} meetingId={meeting.meetingId} occurrenceId={meeting.occurrenceId} meetingNotes={meetingNotes}
              userId={userId} name={name} tab={meetingTab} onTab={setMeetingTab} onClose={closeMeetingPanel}
              canInvite={!!meetingInvite} onInvite={openInvite} breakoutTools={breakoutTools} />
          </div>
        ) : connectTools && company && scopedConversation ? (
          <div className="connect-call-workspace">
            <div className="connect-direct-stage connect-call-main" inert={narrowConnect && connectTab !== null}>
              {stageView}{panel}{over}
            </div>
            <ConnectCallPanel id={connectPanelId} company={company} conversationId={scopedConversation} userId={userId}
              callId={connection.call.id} name={name} tab={connectTab} onTab={setConnectTab} onClose={closeConnectPanel} />
          </div>
        ) : compact ? (
          <div className="connect-direct-stage">
            {stageView}
            {panel}
            {over}
            {breakoutTools && <details><summary>Breakout rooms</summary>{breakoutTools}</details>}
          </div>
        ) : stageView}
        {/* T032.02: the share (grant-aware) with its always-visible stop. */}
        {onStage && stage && (
          <StagePanel
            conversation={stage.conversation}
            command={stage.command}
            revision={stage.revision}
            nameOf={stage.nameOf}
            callId={connection.call.id}
            userId={userId}
            onSources={setStageSources}
          />
        )}
        {/* T043: a listener has nothing to publish: no share, no controls. */}
        {compact ? (
          <footer className="connect-direct-dock">
            <div className="connect-direct-notices">{notices}{connected && requestProps && <CallRequestNotices {...requestProps} />}</div>
            <div className="connect-direct-actions" role="group" aria-label="In-call controls">
              {!listening && <>{controls}{connected && requestProps && <CallRequestButtons {...requestProps} />}{share}</>}
              {dockTools.map(({ key, label, Icon, open, controls, run }) => (
                <button key={key} type="button" className="connect-direct-action" data-tool={key} aria-expanded={open} aria-controls={controls}
                  aria-label={key === 'people' ? undefined : label} onClick={run}>
                  <Icon size={22} aria-hidden="true" />
                  <span>{key === 'people' ? 'People' : 'Chat'}</span>{' '}
                  {key === 'people' && <span className="call-dock-count">{people}</span>}
                </button>
              ))}
              <CallMore
                id={moreId}
                label={meetingPresentation ? 'More meeting tools' : 'More call tools'}
                open={moreOpen}
                onOpen={setMoreOpen}
                tools={tools}
                end={(meetingPresentation || (connectPresentation && groupCall && !cancelOutgoing)) && canHangUp
                  ? { key: 'end', label: endLabel, Icon: PhoneOff, danger: true, disabled: ending, run: () => confirmExit('end') }
                  : undefined}
              >
                {callFeatures}
              </CallMore>
              <button
                type="button"
                className="connect-direct-action connect-direct-hangup"
                aria-label={hangUpLabel}
                disabled={endsForEveryone && ending}
                onClick={requestLeave}
              >
                <PhoneOff size={20} aria-hidden="true" />
                <span>{/^(Leave|Cancel)/.exec(hangUpLabel)?.[0] ?? 'End call'}</span>
              </button>
            </div>
          </footer>
        ) : !listening && (
          <>
            {share}
            {controls}
          </>
        )}
      </LiveKitRoom>
      {!compact && panel}
      {!compact && (
        <footer className="connect-call-footer">
          <div className="connect-call-status">
            {status}
            {callFeatures}
            {notices}
          </div>
          <div className="connect-call-exit">
            <Button
              variant="secondary"
              size="workspace"
              className="button button-secondary"
              onClick={() => leave('user_left')}
            >
              {leaveLabel}
            </Button>
            {canHangUp && (
              <Button className="button button-secondary connect-danger" disabled={ending} onClick={() => void end()}>
                {endLabel}
              </Button>
            )}
          </div>
        </footer>
      )}
    </Modal>
    {company && meeting && meetingInvite && inviteOpen && <MeetingRoomInvite company={company} meeting={meetingInvite} occurrenceId={meeting.occurrenceId} onClose={closeInvite} />}
    {stopAsked && (
      <StopMinutes
        busy={minutes.busy === 'stop'}
        problem={minutes.problem}
        onClose={closeStopMinutes}
        onStop={() => void minutes.stop().then((stopped) => {
          if (!stopped) return; // the question stays open and says why
          closeStopMinutes();
          setMinutesStopped(true);
        })}
      />
    )}
    {exitAction && (
      <Modal open layer={120} title={meetingPresentation
        ? exitAction === 'end' ? 'End meeting for everyone?' : 'Leave meeting?'
        : direct ? 'End call?' : exitAction === 'end' ? 'End call for everyone?' : 'Leave call?'}
        description={exitAction === 'end'
          ? meetingPresentation ? 'Everyone will be disconnected and this meeting occurrence will end.' : 'Everyone will be disconnected from this call.'
          : direct ? 'You will disconnect from this call.' : 'You will disconnect. Others can stay in the room.'}
        onClose={dismissExit} className="meeting-exit-dialog">
        <div className="meeting-exit-actions">
          <Button variant="secondary" onClick={dismissExit}>Cancel</Button>
          <Button variant="destructive" disabled={exitAction === 'end' && !canHangUp} onClick={() => {
            const action = exitAction;
            dismissExit();
            if (action === 'end') void end();
            else leave('user_left');
          }}>{meetingPresentation ? (exitAction === 'end' ? 'End for everyone' : 'Leave meeting')
            : direct ? 'End call' : exitAction === 'end' ? 'End for everyone' : 'Leave call'}</Button>
        </div>
      </Modal>
    )}
    </>
  );
}

/**
 * T039: what a grant may publish: the T032 list, or the meeting's list from
 * a server that sends only that (both are the same moderated list). Absent
 * from older servers: everything the call kind allows.
 */
function grantPublishSources(grant: { publish?: unknown; meeting?: unknown }): string[] | undefined {
  const listed = (grant.publish as { sources?: unknown } | undefined)?.sources;
  if (Array.isArray(listed)) return listed.filter((source): source is string => typeof source === 'string');
  return parseCallMeeting(grant.meeting)?.publishSources;
}
