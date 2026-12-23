import {
  filterBusinessAttemptsForGraph,
  sameBusinessActorBasis,
  type BusinessActorBasis,
} from "../../../../shared/business/attempts";
import { router } from "expo-router";
import { openActiveMeetingLobby } from "../../meetingLobbyNotice";
import {
  AuthorizedNotificationTarget,
  type AttentionTarget,
} from "../../notificationTarget";
import {
  notificationsChanged,
  reportNotificationReceipt,
  resolveNotificationTarget,
  useAppBadgeSync,
} from "../../notifications";
import {
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { AppState, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import type * as NotificationTypes from "expo-notifications";
import { isRunningInExpoGo } from "expo";
import {
  readWorkPages,
  nativeEventScope,
  sameNativeReadBasis,
  confirmedNativeWork,
} from "../../readScopes";
import { setCaptureContext, recoverCamera } from "../../capture";
import { resetConnectScope, type ScopeResetReason } from "../../scope";
import { client, NativeApiError, type Session } from "../../client";
import { useOfflineQueue } from "../../offlineQueue";
import { ANDROID_TELECOM_DELIVERY, nativeCallDelivery, nativeCalls } from "../../callsNative/bridge";
import { rememberPushEnabled, shouldResumePush } from "../../callsNative/pushResume";
import type {
  CallConnection,
  Conversation,
  NativeExpense,
  WorkData,
  WorkTask,
} from "./workspaceTypes";
export function useWorkspaceController() {
  const expoGo = isRunningInExpoGo();
  const [recordEpoch, setRecordEpoch] = useState(0);
  const [attentionEpoch, setAttentionEpoch] = useState(0);
  const [executionEpoch, setExecutionEpoch] = useState(0);
  const seenWorkEvents = useRef(new Set<string>());
  const [policyEpoch, setPolicyEpoch] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const [company, setCompany] = useState("");
  const [error, setError] = useState("");
  const [device, setDevice] = useState("");
  const [listPages, setListPages] = useState(1);
  const [listMore, setListMore] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState("");
  const [work, setWork] = useState<WorkData | null>(null);
  const [inbox, setInbox] = useState<
    {
      eventId: string;
      conversationId: string;
      messageId?: string;
      read: boolean;
      kind?: string;
      createdAt?: string;
    }[]
  >([]);
  const [foreground, setForeground] = useState(
    AppState.currentState === "active",
  );
  const [authorized, setAuthorized] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [call, setCall] = useState<CallConnection | null>(null);
  const restoreSequence = useRef(0);
  const deviceRegistration = useRef<{
    userId: string;
    endpoint: string;
    sessionToken: string;
    id: string;
    pushEnabled: boolean;
    pending: Promise<void>;
  } | null>(null);
  const pollFailure = useRef("");
  const sessionAuthorized = useRef(false);
  // Unlike foreground authorization, this gate also applies while the OS
  // delivers a notification tap before the app has finished resuming.
  const passwordRequired = useRef(false);
  // Content-free authorization fingerprint survives fetched-history background clearing.
  const confirmedBasis = useRef<string | null>(null);
  const confirmedActor = useRef<BusinessActorBasis | null>(null);
  const pendingRefresh = useRef<AbortController | null>(null);
  const currentScope = useRef({
    company,
    sessionId: session?.user.id,
    foreground,
  });
  useLayoutEffect(() => {
    currentScope.current = { company, sessionId: session?.user.id, foreground };
    setCaptureContext({
      serverOrigin: client.endpoint,
      companyId: company,
      userId: session?.user.id ?? "",
      ready: foreground && authorized,
      policyEpoch,
    });
  }, [company, session?.user.id, foreground, authorized, policyEpoch]);
  // Drafts are cleared on 401/403/404 too: the server answers 404 when access
  // was withdrawn, and drafts can hold company data. Contextual 404s (a source
  // that no longer exists) are excluded in the client.
  // T018.02: every registered scoped store (drafts, retry intents, export keys,
  // captures and, on sign-out or a switch, the shared sockets) is reset here.
  function clearPrivate(reason: ScopeResetReason) {
    pendingRefresh.current?.abort();
    pendingRefresh.current = null;
    resetConnectScope(reason);
    confirmedBasis.current = null;
    confirmedActor.current = null;
    sessionAuthorized.current = false;
    setAuthorized(false);
    client.clearGeneration();
    setConversations([]);
    setSelected("");
    setWork(null);
    setInbox([]);
    seenWorkEvents.current.clear();
  }
  async function restore() {
    const sequence = ++restoreSequence.current;
    const generation = client.generation;
    try {
      const value = await client.request<Session>("/auth/session");
      if (
        sequence !== restoreSequence.current ||
        generation !== client.generation ||
        !currentScope.current.foreground
      )
        return;
      const next = value.passwordChangeRequired ? "" : value.companies.some(
        (c) => c.id === currentScope.current.company,
      )
        ? currentScope.current.company
        : (value.companies[0]?.id ?? "");
      if (
        currentScope.current.sessionId &&
        currentScope.current.sessionId !== value.user.id
      )
        clearPrivate("logout");
      else if (currentScope.current.company && currentScope.current.company !== next)
        clearPrivate("company_switch");
      currentScope.current.sessionId = value.user.id;
      client.userId = value.user.id;
      currentScope.current.company = next;
      passwordRequired.current = !!value.passwordChangeRequired;
      sessionAuthorized.current = !value.passwordChangeRequired;
      if (value.passwordChangeRequired) setCall(null);
      setSession(value);
      setCompany(next);
    } catch (e) {
      if (
        sequence !== restoreSequence.current ||
        generation !== client.generation
      )
        return;
      setAuthorized(false);
      setError((e as Error).message);
      if (e instanceof NativeApiError && [401, 403, 404].includes(e.status)) {
        setSession(null);
        setCall(null);
        clearPrivate("logout");
      }
    }
  }
  async function conversationPages(signal: AbortSignal) {
    let cursor = "";
    let rows: Conversation[] = [];
    let more = false;
    for (let page = 0; page < listPages; page++) {
      const v = await client.request<{
        conversations: Conversation[];
        cursor: string;
        hasMore: boolean;
      }>(
        `/companies/${company}/conversations${cursor ? "?cursor=" + encodeURIComponent(cursor) : ""}`,
        "GET",
        undefined,
        signal,
      );
      rows = rows.concat(v.conversations);
      cursor = v.cursor;
      more = v.hasMore;
      if (!more) break;
    }
    return { conversations: rows, hasMore: more };
  }
  async function refresh(
    scope: "all" | "tasks" | "finance" | "attention" = "all",
  ) {
    if (
      !company ||
      !sessionAuthorized.current ||
      !session ||
      !foreground ||
      currentScope.current.company !== company ||
      currentScope.current.sessionId !== session.user.id ||
      !currentScope.current.foreground
    )
      return;
    if (pendingRefresh.current) {
      pendingRefresh.current.abort();
      // A pending refresh may be updating a different list.
      scope = "all";
    }
    const controller = new AbortController();
    pendingRefresh.current = controller;
    const { signal } = controller;
    let generation = client.generation;
    const origin = client.endpoint;
    const userId = session.user.id;
    const current = () =>
      !signal.aborted &&
      generation === client.generation &&
      origin === client.endpoint &&
      currentScope.current.company === company &&
      currentScope.current.sessionId === userId &&
      currentScope.current.foreground;
    const read = <T,>(path: string) =>
      client.request<T>(path, "GET", undefined, signal);
    try {
      // Reauthorize directory/role before displaying scoped lists. A changed role
      // cannot reuse the previous list projection.
      const bootstrap = await read<WorkData>(
        `/companies/${company}/bootstrap`,
      );
      if (!current()) return;
      const nextBasis = JSON.stringify([
        client.endpoint,
        company,
        userId,
        bootstrap.readBasis,
        bootstrap.me.role,
        bootstrap.me.departmentId,
        bootstrap.me.managerId,
        bootstrap.me.memberAccessEpoch,
      ]);
      const accessChanged = confirmedBasis.current !== null && confirmedBasis.current !== nextBasis;
      const sameRole = !accessChanged && sameNativeReadBasis(work, bootstrap);
      if (accessChanged) {
        client.clearGeneration();
        generation = client.generation;
        setAuthorized(false);
        setConversations([]);
        setInbox([]);
        setSelected("");
        setCall(null);
        setListMore(false);
        // T018 review: every scoped store is reset (drafts, export retry
        // keys, captures, ...); the same actor's retry intents are narrowed
        // to the new graph instead of dropped. Sockets stay for mounted views.
        const sameActor = sameBusinessActorBasis(confirmedActor.current, bootstrap.me);
        resetConnectScope("denied", sameActor ? ["business_attempts"] : []);
        if (sameActor)
          filterBusinessAttemptsForGraph(
            client.endpoint,
            company,
            userId,
            bootstrap.me,
          );
        setPolicyEpoch((p) => p + 1);
      }
      confirmedBasis.current = nextBasis;
      confirmedActor.current = bootstrap.me;
      // Confirmed membership changes take effect before subsequent pages arrive.
      // A transport error before bootstrap confirmation preserves the last work.
      setWork(confirmedNativeWork(accessChanged ? null : work, bootstrap));
      const [chat, tasks, expenses, attention] = await Promise.all([
        conversationPages(signal),
        (scope === "finance" || scope === "attention") && sameRole
          ? Promise.resolve(work!.tasks)
          : readWorkPages<WorkTask>(
              read,
              company,
              "tasks",
            ),
        (scope === "tasks" || scope === "attention") && sameRole
          ? Promise.resolve(work!.expenses)
          : readWorkPages<NativeExpense>(
              read,
              company,
              "expenses",
            ),
        read<{ events: typeof inbox }>(
          `/companies/${company}/communication/inbox`,
        ),
      ]);
      if (!current()) return;
      setConversations(chat.conversations);
      setListMore(chat.hasMore);
      setWork({ ...bootstrap, tasks, expenses });
      setAuthorized(true);
      setAttentionEpoch((old) => old + 1);
      setExecutionEpoch((old) => old + 1);
      let businessChanged = false,
        otherScope = false;
      for (const event of attention.events) {
        if (seenWorkEvents.current.has(event.eventId)) continue;
        seenWorkEvents.current.add(event.eventId);
        const changed = nativeEventScope(event.kind ?? "");
        if (changed) {
          businessChanged = true;
          if (scope !== "all" && changed !== scope) otherScope = true;
        }
      }
      if (businessChanged) setRecordEpoch((old) => old + 1);
      setInbox(attention.events);
      if (otherScope) {
        pendingRefresh.current = null;
        await refresh("all");
      }
    } catch (error) {
      if (current()) throw error;
    } finally {
      if (pendingRefresh.current === controller) pendingRefresh.current = null;
      controller.abort();
    }
  }
  /**
   * Registers this device session. `push`:
   * - `true`: the user explicitly asked for notification hints (Account action),
   *   so permission may be requested and the token is attached;
   * - `false`: register without touching the stored push token. Sign-in uses
   *   this, so a shared phone never attaches push for a user who did not opt in.
   * `rotated` carries a token delivered by the push token change listener; it
   * is only passed for the user who opted in during this session.
   */
  async function registerDevice(
    push = false,
    rotated?: NotificationTypes.DevicePushToken,
  ) {
    // A browser preview has no Android/iOS device token or native call surface.
    if (Platform.OS === "web") {
      if (push || rotated) throw new Error("Push notifications require the mobile app.");
      return;
    }
    if (expoGo && (push || rotated))
      throw new Error("Push notifications are unavailable in Expo Go.");
    const userId = session?.user.id;
    if (!userId || session?.passwordChangeRequired) return;
    const { token: sessionToken, endpoint } = client;
    // System permission prompts can outlive a sign-out or server change.
    const current = () =>
      currentScope.current.sessionId === userId &&
      client.token === sessionToken &&
      client.endpoint === endpoint;
    if (!current()) return;
    let token = rotated;
    if (push && !token) {
      const Notifications = await import("expo-notifications");
      if (!current()) return;
      if (Platform.OS === "android")
        await Notifications.setNotificationChannelAsync("schach-updates", {
          name: "Company updates",
          importance: Notifications.AndroidImportance.DEFAULT,
        });
      if (!current()) return;
      const permission = await Notifications.requestPermissionsAsync();
      if (!current()) return;
      if (!permission.granted)
        throw new Error(
          permission.canAskAgain === false
            ? "Notifications are disabled for Workspace. Enable them in device Settings."
            : "Notifications are disabled on this device.",
        );
      token = await Notifications.getDevicePushTokenAsync();
    }
    if (!current()) return;
    const platform = Platform.OS === "ios" ? "ios" : "android";
    const pushData = token?.data;
    if (
      token &&
      (token.type !== platform ||
        typeof pushData !== "string" ||
        !pushData.trim())
    )
      throw new Error(
        "This build did not provide a valid device notification token.",
      );
    if (
      deviceRegistration.current?.userId !== userId ||
      deviceRegistration.current.endpoint !== endpoint ||
      deviceRegistration.current.sessionToken !== sessionToken
    ) {
      deviceRegistration.current = {
        userId, endpoint, sessionToken, id: "", pushEnabled: false, pending: Promise.resolve(),
      };
    }
    const registration = deviceRegistration.current;
    // Sign-in registration and permission approval may finish together. Reuse
    // the first acknowledged device ID for the next request in this session.
    const next = registration.pending.catch(() => {}).then(async () => {
      if (!current()) return;
      const id = registration.id || await SecureStore.getItemAsync("schach.device." + userId);
      if (!current()) return;
      // T030: the native call capability of this build (omitted where none exists).
      const callDelivery = await nativeCallDelivery();
      if (!current()) return;
      const result = await client.request<{ id: string }>("/devices", "POST", {
        ...(id ? { deviceId: id } : {}),
        platform,
        name: "Workspace mobile",
        ...(token
          ? {
              pushProvider: platform === "ios" ? "apns" : "fcm",
              pushToken: pushData,
            }
          : {}),
        ...(callDelivery !== undefined ? { callDelivery } : {}),
      });
      if (!current()) return;
      if (callDelivery === ANDROID_TELECOM_DELIVERY) await nativeCalls()?.arm().catch(() => {});
      registration.id = result.id;
      if (push && token) {
        registration.pushEnabled = true;
        await rememberPushEnabled(userId);
      }
      setDevice(result.id);
      await SecureStore.setItemAsync("schach.device." + userId, result.id);
    });
    registration.pending = next;
    await next;
  }
  function invalidatePrivateViews() {
    client.clearGeneration();
    setPolicyEpoch((p) => p + 1);
  }
  const restoreEvent = useEffectEvent(restore);
  const refreshEvent = useEffectEvent(refresh);
  const registerEvent = useEffectEvent(registerDevice);
  const clearEvent = useEffectEvent(clearPrivate);
  const enterCompanyEvent = useEffectEvent(enterCompany);
  const sessionId = session?.passwordChangeRequired ? undefined : session?.user.id;
  useEffect(() => {
    client.onPolicyChange = (status, required) => {
      clearEvent(status === 401 ? "logout" : "denied");
      setPolicyEpoch((p) => p + 1);
      if (required) {
        restoreSequence.current++;
        passwordRequired.current = true;
        setSession((s) => s && { ...s, passwordChangeRequired: true });
        setCompany("");
        setCall(null);
        deviceRegistration.current = null;
        setDevice("");
      }
      if (status === 401) {
        deviceRegistration.current = null;
        setDevice("");
        setCall(null);
        setSession(null);
      }
    };
    const restored = client
      .restore()
      .then(async () => {
        if (client.token) await restoreEvent();
      })
      .finally(() => setRestoring(false));
    const subscription = AppState.addEventListener("change", (state) => {
      currentScope.current.foreground = state === "active";
      setForeground(state === "active");
      if (state !== "active") {
        restoreSequence.current++;
        sessionAuthorized.current = false;
        client.clearGeneration();
        setAuthorized(false);
        setConversations([]);
        setWork(null);
        setInbox([]);
      } else if (client.token) {
        void restoreEvent()
          .then(() => refreshEvent())
          .then(() => {
            if (Platform.OS === "android" && currentScope.current.foreground)
              return recoverCamera();
          })
          .catch((e) => setError(e.message));
      }
    });
    let disposed = false;
    let stopNotifications = () => {};
    if (Platform.OS !== "web" && !expoGo) {
      void import("expo-notifications")
        .then((Notifications) => {
          if (disposed) return;
          if (Platform.OS === "android" && "setNotificationChannelAsync" in Notifications) {
            void Notifications.setNotificationChannelAsync("schach-incoming-calls", {
              name: "Incoming calls",
              importance: Notifications.AndroidImportance.HIGH,
              vibrationPattern: [0, 350, 250, 350],
            }).catch(() => {});
          }
          // Foreground hints contain fixed event categories and no record content.
          Notifications.setNotificationHandler({
            handleNotification: async (notification) => {
              const incoming = typeof notification.request?.content.data?.callId === "string";
              return {
                shouldShowBanner: !incoming,
                shouldShowList: !incoming,
                shouldPlaySound: false,
                shouldSetBadge: false,
              };
            },
          });
          // T026.04: "displayed" and "opened" are reported for this device
          // separately from the provider's acceptance. Only ids are sent.
          const receipt = (data: unknown, state: "displayed" | "opened") => {
            const hint = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
            const id = deviceRegistration.current?.id;
            if (
              client.token && id && !passwordRequired.current &&
              typeof hint.eventId === "string" && typeof hint.companyId === "string" &&
              typeof hint.attentionId !== "string"
            )
              void reportNotificationReceipt(hint.companyId, hint.eventId, id, state).then(() => {
                // Opening marks the notification read: refresh the icon badge.
                if (state === "opened") notificationsChanged();
              });
          };
          const received = Notifications.addNotificationReceivedListener((notification) => {
            receipt(notification.request?.content.data, "displayed");
            notificationsChanged();
            if (client.token) void restoreEvent();
          });
          const tokenChange = Notifications.addPushTokenListener((token) => {
            const registration = deviceRegistration.current;
            if (registration?.pushEnabled &&
              registration.userId === currentScope.current.sessionId &&
              registration.sessionToken === client.token &&
              registration.endpoint === client.endpoint)
              void registerEvent(false, token).catch((e) =>
                setError(e.message),
              );
          });
          const notificationTarget = new AuthorizedNotificationTarget(
            () => client.request<Session>("/auth/session"),
            (company, id) =>
              client.request(`/companies/${company}/conversations/${id}`),
            (target) => {
              if (
                target.companyId &&
                currentScope.current.company !== target.companyId
              ) {
                // Same path as a manual switch: ends any call from the old company.
                enterCompanyEvent(target.companyId);
              }
              if ("inbox" in target) {
                router.push({ pathname: "/(tabs)/inbox", params: { view: "notifications" } });
                return;
              }
              if ("route" in target) {
                if (target.route.pathname === "/chat/[id]") setSelected(target.route.params.id);
                router.push(target.route);
                return;
              }
              if ("taskId" in target) {
                router.push({
                  pathname: "/task/[id]",
                  params: { id: target.taskId, company: target.companyId },
                });
                return;
              }
              if ("expenseId" in target) {
                router.push({
                  pathname: "/expense/[id]",
                  params: { id: target.expenseId, company: target.companyId },
                });
                return;
              }
              setSelected(target.conversationId);
              if (target.meetingId && target.occurrenceId) {
                if (target.panel === "lobby" && openActiveMeetingLobby({ company: target.companyId, meetingId: target.meetingId, occurrenceId: target.occurrenceId })) return;
                // T036: a meeting reminder opens its occurrence with Join.
                router.push({
                  pathname: "/meeting/[id]",
                  params: { id: target.meetingId, occurrence: target.occurrenceId, company: target.companyId, ...(target.panel ? { panel: target.panel } : {}) },
                });
                return;
              }
              router.push({
                pathname: "/chat/[id]",
                params: {
                  id: target.conversationId,
                  company: target.companyId,
                  ...(target.messageId ? { messageId: target.messageId } : {}),
                },
              });
            },
            () => client.generation,
            // Single-item endpoint re-authorizes the item for the current session.
            (company, id) =>
              client
                .request<{ item: AttentionTarget }>(
                  `/companies/${company}/attention/${encodeURIComponent(id)}`,
                )
                .then((r) => r.item),
            // T026.03: the notification event is re-authorized at open time.
            resolveNotificationTarget,
          );
          const openResponse = (
            response: NotificationTypes.NotificationResponse | null,
          ) => {
            if (!disposed && response && client.token && !passwordRequired.current) {
              receipt(response.notification.request.content.data, "opened");
              void notificationTarget
                .open(
                  response.notification.request.content.data,
                  response.notification.request.identifier,
                )
                .catch((e) => {
                  if (!disposed) setError(e.message);
                });
            }
          };
          const response =
            Notifications.addNotificationResponseReceivedListener(openResponse);
          void restored
            .then(() =>
              disposed
                ? null
                : Notifications.getLastNotificationResponseAsync(),
            )
            .then(openResponse)
            .catch((e) => {
              if (!disposed) setError(e.message);
            });
          stopNotifications = () => {
            received.remove();
            tokenChange.remove();
            response.remove();
            Notifications.setNotificationHandler(null);
          };
        })
        .catch((e) => {
          if (!disposed) setError(e.message);
        });
    }
    return () => {
      disposed = true;
      client.onPolicyChange = undefined;
      subscription.remove();
      stopNotifications();
    };
  }, [expoGo]);
  useEffect(() => {
    if (deviceRegistration.current?.userId !== sessionId) deviceRegistration.current = null;
    if (sessionId && Platform.OS !== "web")
      // T030: sign-out cleared the push token; resume pushes the person enabled.
      void shouldResumePush(sessionId, expoGo)
        .then((push) => registerEvent(push))
        .catch((e) => setError(e.message));
  }, [sessionId]);
  useEffect(() => {
    if (!sessionId || !foreground || !company) return;
    // Errors raised by the background poll are cleared by the next successful
    // poll; errors from user actions stay until dismissed or the company changes.
    const succeeded = () => {
      const stale = pollFailure.current;
      pollFailure.current = "";
      if (stale) setError((current) => (current === stale ? "" : current));
    };
    const failed = (e: Error) => {
      pollFailure.current = e.message;
      setError(e.message);
    };
    void Promise.resolve()
      .then(() => refreshEvent())
      .then(succeeded, failed);
    const timer = setInterval(() => {
      if (!pendingRefresh.current)
        void (
          sessionAuthorized.current
            ? refreshEvent()
            : restoreEvent().then(() => refreshEvent())
        ).then(succeeded, failed);
    }, 15000);
    return () => clearInterval(timer);
  }, [company, sessionId, foreground, listPages]);
  async function signIn(
    endpoint: string,
    email: string,
    password: string,
    code: string,
    recovery: string,
  ) {
    resetConnectScope("logout");
    const value = await client.login(endpoint, email, password, code, recovery);
    passwordRequired.current = !!value.passwordChangeRequired;
    sessionAuthorized.current = !value.passwordChangeRequired;
    setSession(value);
    setCompany(value.passwordChangeRequired ? "" : (value.companies[0]?.id ?? ""));
    setError("");
  }
  async function signOut() {
    if (!currentScope.current.sessionId) return;
    currentScope.current.sessionId = undefined;
    currentScope.current.company = "";
    restoreSequence.current++;
    setCall(null);
    deviceRegistration.current = null;
    clearPrivate("logout");
    setSession(null);
    setCompany("");
    setDevice("");
    setError("");
    const revocation = client.logout();
    const generation = client.generation;
    const { confirmed } = await revocation;
    if (!confirmed && generation === client.generation)
      setError("Signed out on this device. Workspace could not confirm server sign-out.");
  }
  /** Re-reads the account's companies (after accepting an invitation) and
   * enters the joined company when none is selected yet. */
  async function reloadSession(joined?: string) {
    const generation = client.generation;
    const value = await client.request<Session>("/auth/session");
    if (generation !== client.generation || value.user.id !== currentScope.current.sessionId)
      throw Error("Account access changed.");
    restoreSequence.current++;
    setSession(value);
    passwordRequired.current = !!value.passwordChangeRequired;
    if (value.passwordChangeRequired) {
      if (company) clearPrivate("denied");
      setCall(null);
      setCompany("");
      sessionAuthorized.current = false;
      throw Error("Workspace still requires a password change. Check your session again or sign out.");
    }
    sessionAuthorized.current = true;
    const ids = value.companies.map((c) => c.id);
    const next =
      company && ids.includes(company)
        ? company
        : joined && ids.includes(joined)
          ? joined
          : (ids[0] ?? "");
    if (next !== company) enterCompany(next);
  }
  function select(id: string) {
    if (id === selected) return;
    client.clearGeneration();
    setSelected(id);
  }
  async function retryCompanyAccess() {
    if (!currentScope.current.foreground || !session) return;
    if (!sessionAuthorized.current) await restore();
    // refresh checks that the captured actor and company are still current.
    await refresh();
  }
  function switchCompany(id: string) {
    if (id === company || company !== currentScope.current.company ||
        session?.user.id !== currentScope.current.sessionId || !currentScope.current.foreground) return;
    if (!sessionAuthorized.current || session?.passwordChangeRequired || !session?.companies.some((c) => c.id === id)) {
      setError("Company unavailable.");
      return;
    }
    enterCompany(id);
  }
  /** Leaves the current company (ending its call) and enters an authorized one. */
  function enterCompany(id: string) {
    setListPages(1);
    setListMore(false);
    currentScope.current.company = id;
    setCall(null);
    clearPrivate("company_switch");
    setError("");
    sessionAuthorized.current = true;
    setCompany(id);
  }
  // T024: durable drafts and the offline queue of this company and user.
  useOfflineQueue(company, session?.user.id ?? "", foreground && authorized, work?.me.role === "viewer");
  // T026.03: the icon badge follows reads and returns to the foreground.
  useAppBadgeSync(company, session?.user.id ?? "", foreground && authorized);
  return {
    session,
    company,
    device,
    policyEpoch,
    recordEpoch,
    attentionEpoch,
    executionEpoch,
    invalidatePrivateViews,
    conversations,
    listMore,
    loadMoreConversations: () => setListPages((p) => p + 1),
    selected,
    work,
    inbox,
    // Only session navigation can use appActive. Company data stays behind foreground.
    appActive: foreground && !!session && !session.passwordChangeRequired,
    foreground: foreground && authorized,
    restoring,
    error,
    setError,
    refresh,
    signIn,
    signOut,
    select,
    switchCompany,
    retryCompanyAccess,
    reloadSession,
    registerDevice,
    call,
    setCall,
  };
}
