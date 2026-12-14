import { ScreenHeading, mobileUI } from "./MobileUI";
import {
  useState,
  useEffect,
  useEffectEvent,
  useRef,
  useLayoutEffect,
} from "react";
import { StyleSheet } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { isRunningInExpoGo } from "expo";
import { Page, useWorkspace, styles } from "./Workspace";
import { Action } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import ChangePassword from "./ChangePassword";
import AttentionPreferences from "./AttentionPreferences";
import PasswordInput from "./PasswordInput";
import { confirmAction } from "./confirmAction";
import { signOutConfirmation } from "../../shared/auth/confirmation";
import { colors, metrics, space, typeScale } from "./mobileTheme";
export default function AccountScreen() {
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
  const [devices, setDevices] = useState<
    { id: string; name: string; active: boolean; platform: string }[]
  >([]);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [showAttention, setShowAttention] = useState(false);
  const [muted, setMuted] = useState(false);
  const [quietStart, setQuietStart] = useState("");
  const [quietEnd, setQuietEnd] = useState("");
  const [password, setPassword] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[]>([]);
  const scrubFetched = useEffectEvent(() => {
    setDevices([]);
    setDevicesLoaded(false);
    setShowAttention(false);
    setSecret("");
    setRecovery([]);
    setPassword("");
    setCode("");
  });
  useEffect(() => {
    void Promise.resolve().then(() => {
      scrubFetched();
      setDisclosedScope(scope);
    });
  }, [scope]);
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
        description="Manage sign-in security, devices and notifications."
      />
      {w.work && <Action title="Attention delivery preferences" onPress={() => setShowAttention(true)} />}
      {showAttention && <AttentionPreferences key={scope} onClose={() => setShowAttention(false)} />}
      <Box style={mobileUI.surface}>
        <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
          Notifications
        </Text>
        {isRunningInExpoGo() ? (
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
          onPress={() =>
            void guardedRequest<{ devices: typeof devices }>("/devices")
              .then((v) => {
                setDevices(v.devices);
                setDevicesLoaded(true);
              })
              .catch((e) => w.setError(e.message))
          }
        />
        {devicesLoaded && devices.length === 0 && (
          <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
            No devices are registered to this account.
          </Text>
        )}
        {devices.map((d) => (
          <Box key={d.id} style={accountStyles.device}>
            <Text style={accountStyles.label}>{d.name}</Text>
            <Text style={mobileUI.secondary}>
              {d.platform} · {d.active ? "Active" : "Revoked"}
              {d.id === w.device ? " · This device" : ""}
            </Text>
            {d.active && (
              <Action
                title="Revoke this device session in every company"
                onPress={async () => {
                  if (
                    !(await confirmAction({
                      title: "Revoke this device session?",
                      description:
                        d.id === w.device
                          ? "Revoking this device will sign you out of Workspace here."
                          : `${d.name} will be signed out of Workspace in every company.`,
                      confirmLabel:
                        d.id === w.device
                          ? "Revoke and sign out"
                          : "Revoke session",
                    }))
                  )
                    return;
                  await guardedRequest(
                    "/devices/" + d.id + "/revoke",
                    "POST",
                    {},
                  )
                    .then(() => {
                      if (d.id === w.device) return w.signOut();
                      setDevices((rows) =>
                        rows.map((row) =>
                          row.id === d.id ? { ...row, active: false } : row,
                        ),
                      );
                    })
                    .catch((e) => w.setError(e.message));
                }}
              />
            )}
          </Box>
        ))}
      </Box>
      <Box style={mobileUI.surface}>
        <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
          Authenticator protection
        </Text>
        <Box style={accountStyles.field}>
          <Text style={accountStyles.label}>Current password</Text>
          <PasswordInput
            style={[styles.input, accountStyles.input]}
            accessibilityLabel="Current password for authenticator"
            autoComplete="current-password"
            textContentType="password"
            value={password}
            onChangeText={setPassword}
          />
        </Box>
        <Action
          title="Set up authenticator"
          onPress={() =>
            void guardedRequest<{ secret: string }>("/auth/mfa/setup", "POST", {
              password,
            })
              .then((v) => {
                setSecret(v.secret);
                setPassword("");
              })
              .catch((e) => w.setError(e.message))
          }
        />
        {!!secret && (
          <Box style={accountStyles.securityDetail}>
            <Text style={copyStyle.text}>
              Add this secret to your authenticator, then enter a current code.
            </Text>
            <Text selectable style={accountStyles.label}>
              {secret}
            </Text>
            <Box style={accountStyles.field}>
              <Text style={accountStyles.label}>Authenticator code</Text>
              <TextInput
                style={[styles.input, accountStyles.input]}
                accessibilityLabel="Authenticator confirmation code"
                keyboardType="number-pad"
                value={code}
                onChangeText={setCode}
              />
            </Box>
            <Action
              title="Confirm authenticator"
              onPress={() =>
                void guardedRequest<{ recoveryCodes: string[] }>(
                  "/auth/mfa/confirm",
                  "POST",
                  { code },
                )
                  .then((v) => {
                    setRecovery(v.recoveryCodes);
                    setSecret("");
                    setCode("");
                  })
                  .catch((e) => w.setError(e.message))
              }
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
              onPress={() => setRecovery([])}
            />
          </Box>
        )}
      </Box>
      <Box style={mobileUI.surface}>
        <ChangePassword />
      </Box>
      <Action
        title="Sign out"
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
