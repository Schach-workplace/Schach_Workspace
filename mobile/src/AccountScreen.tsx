import { FilterBar, ScreenHeading, mobileUI } from "./MobileUI";
import {
  useState,
  useEffect,
  useEffectEvent,
  useRef,
  useLayoutEffect,
} from "react";
import { Platform, StyleSheet } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { isRunningInExpoGo } from "expo";
import { Page, useWorkspace, styles } from "./Workspace";
import { Action } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import ChangePassword from "./ChangePassword";
import AccountEmail from "./AccountEmail";
import AttentionPreferences from "./AttentionPreferences";
import NotificationCenterPanel from "./NotificationCenterPanel";
import { markNotificationsRead, resolveNotificationTarget } from "./notifications";
import { router } from "expo-router";
import { openActiveMeetingLobby } from "./meetingLobbyNotice";
import { conversationDisplayName } from "../../shared/communication/identity";
import PasswordInput from "./PasswordInput";
import { confirmAction } from "./confirmAction";
import { signOutConfirmation } from "../../shared/auth/confirmation";
import { colors, metrics, space, typeScale } from "./mobileTheme";
import { useDevices } from "./features/account/security/useDevices";
import { useTwoStep } from "./features/account/security/useTwoStep";

const accountTabs = [
  { value: "profile", label: "Profile" },
  { value: "security", label: "Security" },
  { value: "notifications", label: "Notifications" },
  { value: "devices", label: "Devices" },
] as const;

export default function AccountScreen() {
  const [tab, setTab] = useState<(typeof accountTabs)[number]["value"]>("profile");
  const w = useWorkspace();
  const scope = [
    client.generation,
    w.session?.user.id,
    w.company,
    w.foreground,
    w.policyEpoch,
  ].join(":");
  const [disclosedScope, setDisclosedScope] = useState(scope);
  const current = useRef(scope);
  useLayoutEffect(() => {
    current.current = scope;
  }, [scope]);
  async function guardedRequest<T>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    if (!w.foreground || !w.session)
      throw Error("Check current account access.");
    const captured = scope;
    const value = await client.request<T>(path, method, body);
    if (current.current !== captured) throw Error("Account access changed.");
    return value;
  }
  const [showAttention, setShowAttention] = useState(false);
  const [muted, setMuted] = useState(false);
  const [quietStart, setQuietStart] = useState("");
  const [quietEnd, setQuietEnd] = useState("");
  // The logic of both sections is shared with the new pages (M11-T02, M11-T04)
  const access = { userId: w.session?.user.id, scope, foreground: w.foreground };
  const twoStep = useTwoStep(access);
  const { password, secret, code, recoveryCodes: recovery, status: mfa, busy: mfaBusy } = twoStep;
  const mfaError = twoStep.message || (mfa ? "" : (twoStep.loadError?.message ?? ""));
  const deviceList = useDevices({ ...access, thisDevice: w.device });
  const devices = deviceList.devices ?? [];
  const scrubFetched = useEffectEvent(() => {
    setTab("profile");
    setShowAttention(false);
  });
  useEffect(() => {
    void Promise.resolve().then(() => {
      scrubFetched();
      setDisclosedScope(scope);
    });
  }, [scope]);
  async function disableAuthenticator() {
    const confirmed = await confirmAction({
      title: "Disable authenticator protection?",
      description: "Other sessions will be signed out and existing recovery codes will stop working.",
      confirmLabel: "Disable authenticator",
    });
    if (confirmed) await twoStep.turnOff();
  }
  if (!w.foreground || disclosedScope !== scope)
    return (
      <Page safeBottom>
        <Text style={copyStyle.text} accessibilityLiveRegion="polite">
          Checking current account access.
        </Text>
      </Page>
    );
  return (
    <Page safeBottom>
      <ScreenHeading
        title="Account"
      />
      <FilterBar tabs label="Account sections" value={tab} onChange={setTab}
        options={accountTabs} disabled={mfaBusy || !!secret || recovery.length > 0} />
      {/* Keep drafts mounted while navigating sections. The scope gate above still owns teardown. */}
      <Box style={tab === "profile" ? accountStyles.fields : accountStyles.hidden}
        accessibilityElementsHidden={tab !== "profile"}
        importantForAccessibility={tab === "profile" ? "auto" : "no-hide-descendants"}>
        <Box style={mobileUI.surface}>
          <Text style={mobileUI.sectionTitle} accessibilityRole="header">{w.work?.me?.name || "Profile"}</Text>
          {!!w.work?.company?.name && <Text style={mobileUI.secondary}>{w.work.company.name}</Text>}
        </Box>
        {w.session && <AccountEmail key={scope} />}
      </Box>
      <Box style={tab === "security" ? accountStyles.fields : accountStyles.hidden}
        accessibilityElementsHidden={tab !== "security"}
        importantForAccessibility={tab === "security" ? "auto" : "no-hide-descendants"}>
        <Box style={mobileUI.surface}>
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Authenticator protection
          </Text>
          <Text style={copyStyle.text} accessibilityLiveRegion="polite">
            {mfa?.enabled ? "Enabled"
              : mfa?.configured ? "Off"
              : mfa ? "Authenticator setup is unavailable on this server."
              : mfaError ? "Authenticator status is unavailable." : "Checking authenticator status…"}
          </Text>
          {!!mfaError && (
            <Box style={accountStyles.field}>
              <Text style={copyStyle.text} accessibilityLiveRegion="polite">{mfaError}</Text>
              {!mfa && <Action title="Retry authenticator status" onPress={twoStep.readAgain} />}
            </Box>
          )}
          {mfa?.configured && !secret && (
            <Box style={accountStyles.field}>
              <Text style={accountStyles.label}>Current password</Text>
              <PasswordInput
                style={[styles.input, accountStyles.input]}
                accessibilityLabel="Current password for authenticator"
                autoComplete="current-password"
                textContentType="password"
                value={password}
                onChangeText={twoStep.setPassword}
              />
            </Box>
          )}
          {mfa?.configured && !mfa.enabled && !secret && (
            <Action title="Set up authenticator" busy={mfaBusy} disabled={!password}
              onPress={() => void twoStep.setUp()} />
          )}
          {!!secret && (
            <Box style={accountStyles.securityDetail}>
              <Text style={copyStyle.text}>
                Add this secret to your authenticator, then enter a current code.
              </Text>
              <Text selectable style={accountStyles.label}>
                {secret}
              </Text>
            </Box>
          )}
          {mfa?.configured && (!!secret || mfa.enabled) && (
            <Box style={accountStyles.field}>
              <Text style={accountStyles.label}>Current authenticator code</Text>
              <TextInput
                style={[styles.input, accountStyles.input]}
                accessibilityLabel="Current authenticator code"
                autoComplete="one-time-code"
                keyboardType="number-pad"
                maxLength={6}
                value={code}
                onChangeText={twoStep.setCode}
              />
              <Action
                title={mfa.enabled ? "Disable authenticator" : "Confirm authenticator"}
                busy={mfaBusy}
                disabled={code.length !== 6 || (mfa.enabled && !password)}
                onPress={() => void (mfa.enabled ? disableAuthenticator() : twoStep.confirm())}
              />
            </Box>
          )}
          {recovery.length > 0 && (
            <Box style={accountStyles.securityDetail}>
              <Text style={copyStyle.text} accessibilityLiveRegion="polite">
                Store these single-use recovery codes privately.
              </Text>
              {recovery.map((c) => (
                <Text selectable key={c} style={accountStyles.label}>
                  {c}
                </Text>
              ))}
              <Action
                title="I stored my recovery codes"
                onPress={twoStep.codesSaved}
              />
            </Box>
          )}
        </Box>
        <Box style={mobileUI.surface}>
          <ChangePassword key={scope} />
        </Box>
      </Box>
      <Box style={tab === "notifications" ? accountStyles.fields : accountStyles.hidden}
        accessibilityElementsHidden={tab !== "notifications"}
        importantForAccessibility={tab === "notifications" ? "auto" : "no-hide-descendants"}>
        {w.work && <Action title="Attention delivery preferences" onPress={() => setShowAttention(true)} />}
        {showAttention && <AttentionPreferences key={scope} onClose={() => setShowAttention(false)} />}
        <Box style={mobileUI.surface}>
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Notifications
          </Text>
          <NotificationCenterPanel
            company={w.company}
            userId={w.session?.user.id ?? ""}
            enabled={w.foreground}
            roomName={(id) => {
              const room = w.conversations.find((c) => c.id === id);
              return room ? conversationDisplayName(room, w.work?.people ?? []) || undefined : undefined;
            }}
            onOpen={(item) => {
              // T026.03: re-authorized for this session before anything opens.
              void resolveNotificationTarget(w.company, item.eventId)
                .then((target) => {
                  if (!target) {
                    w.setError("This notification is no longer available.");
                    return;
                  }
                  void markNotificationsRead(w.company, [item.eventId]).catch(() => {});
                  const messageId = target.threadRootId ?? target.messageId;
                  w.select(target.conversationId);
                  if (target.meetingId && target.occurrenceId) {
                    if (target.kind === "meeting_lobby" && openActiveMeetingLobby({ company: target.companyId, meetingId: target.meetingId, occurrenceId: target.occurrenceId })) return;
                    // T036: a meeting reminder opens its occurrence with Join.
                    router.push({
                      pathname: "/meeting/[id]",
                      params: { id: target.meetingId, occurrence: target.occurrenceId, company: target.companyId, ...(target.kind === "meeting_lobby" ? { panel: "lobby" } : {}) },
                    });
                    return;
                  }
                  router.push({
                    pathname: "/chat/[id]",
                    params: {
                      id: target.conversationId,
                      company: target.companyId,
                      ...(messageId ? { messageId } : {}),
                    },
                  });
                })
                .catch((e) => w.setError((e as Error).message));
            }}
          />
          {Platform.OS === "web" ? (
            <Text style={copyStyle.text}>Push notifications require the mobile app.</Text>
          ) : isRunningInExpoGo() ? (
            <Text style={copyStyle.text}>
              Push notifications are unavailable in Expo Go. Inbox updates still
              refresh while Workspace is open.
            </Text>
          ) : (
            <>
              <Action
                title="Enable private notification hints"
                onPress={() =>
                  void w.registerDevice(true).catch((e) => w.setError(e.message))
                }
              />
              <Box style={accountStyles.fields}>
                <Text accessibilityRole="header" style={accountStyles.label}>
                  Quiet hours
                </Text>
                <Text style={mobileUI.secondary}>
                  Use 24-hour time. Quiet hours save when you mute or unmute
                  this company.
                </Text>
                <Box style={accountStyles.field}>
                  <Text style={accountStyles.label}>Starts at</Text>
                  <TextInput
                    placeholderTextColor={colors.secondary}
                    style={[styles.input, accountStyles.input]}
                    accessibilityLabel="Quiet hours start"
                    placeholder="22:00"
                    value={quietStart}
                    onChangeText={setQuietStart}
                  />
                </Box>
                <Box style={accountStyles.field}>
                  <Text style={accountStyles.label}>Ends at</Text>
                  <TextInput
                    placeholderTextColor={colors.secondary}
                    style={[styles.input, accountStyles.input]}
                    accessibilityLabel="Quiet hours end"
                    placeholder="07:00"
                    value={quietEnd}
                    onChangeText={setQuietEnd}
                  />
                </Box>
              </Box>
              <Action
                title={muted ? "Unmute this company" : "Mute this company"}
                onPress={() =>
                  void guardedRequest(
                    `/companies/${w.company}/devices/${w.device}/preferences`,
                    "POST",
                    {
                      muted: !muted,
                      timezone: w.work?.company.timezone ?? "Asia/Kolkata",
                      quietStart,
                      quietEnd,
                    },
                  )
                    .then(() => setMuted((v) => !v))
                    .catch((e) => w.setError(e.message))
                }
              />
            </>
          )}
        </Box>
      </Box>
      <Box style={tab === "devices" ? accountStyles.fields : accountStyles.hidden}
        accessibilityElementsHidden={tab !== "devices"}
        importantForAccessibility={tab === "devices" ? "auto" : "no-hide-descendants"}>
        <Box style={mobileUI.surface}>
          <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
            Privacy and devices
          </Text>
          <Text style={mobileUI.secondary}>
            Private content is fetched after checking current access and is not
            retained for offline use. Exported files are independent copies.
          </Text>
          <Action
            title="List my registered devices"
            onPress={() => void deviceList.read().catch((e: Error) => w.setError(e.message))}
          />
          {deviceList.devices?.length === 0 && (
            <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
              No devices are registered to this account.
            </Text>
          )}
          {devices.map((d) => (
            <Box key={d.id} style={accountStyles.device}>
              <Text style={accountStyles.label}>{d.name}</Text>
              <Text style={mobileUI.secondary}>
                {d.platform} · {d.active ? "Active" : "Revoked"}
                {d.thisPhone ? " · This device" : ""}
              </Text>
              {d.active && (
                <Action
                  title="Revoke this device session in every company"
                  variant="destructive"
                  onPress={async () => {
                    if (
                      !(await confirmAction({
                        title: "Revoke this device session?",
                        description:
                          d.thisPhone
                            ? "Revoking this device will sign you out of Workspace here."
                            : `${d.name} will be signed out of Workspace in every company.`,
                        confirmLabel:
                          d.thisPhone
                            ? "Revoke and sign out"
                            : "Revoke session",
                      }))
                    )
                      return;
                    await deviceList
                      .signOut(d.id)
                      .then(() => (d.thisPhone ? w.signOut() : undefined))
                      .catch((e) => w.setError(e.message));
                  }}
                />
              )}
            </Box>
          ))}
        </Box>
      </Box>
      <Action
        title="Sign out"
        variant="destructive"
        onPress={async () => {
          if (await confirmAction(signOutConfirmation)) {
            await w.signOut().catch((e) => w.setError(e.message));
          }
        }}
      />
    </Page>
  );
}

const accountStyles = StyleSheet.create({
  fields: { gap: space.md },
  hidden: { display: "none" },
  field: { gap: space.sm },
  label: { fontSize: typeScale.support, fontWeight: "600", color: colors.text },
  input: { marginVertical: 0 },
  device: {
    paddingTop: space.md,
    gap: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  securityDetail: {
    padding: space.md,
    gap: space.sm,
    borderRadius: metrics.radius,
    backgroundColor: colors.canvas,
  },
});
