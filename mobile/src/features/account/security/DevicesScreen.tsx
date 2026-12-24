// No drawing: follows Account
// M11-T04.2: the phones and browsers that are signed in, and Sign out for each.
import { useState } from "react";
import { StyleSheet } from "react-native";
import { client } from "../../../client";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { TextButton } from "../../../ui/TextButton";
import { space } from "../../../ui/theme";
import { clockWords } from "../../chat/logic/chatTime";
import { deviceTimeZone } from "../../meetings/useMeetingCalendar";
import { SignOutSheet } from "../../more/SignOutSheet";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { daysAgo, instantDay } from "../../tasks/taskDetailWords";
import { deviceChanged, useDevices, type Device } from "./useDevices";

const PLATFORM: Record<string, string> = { android: "Android phone", ios: "iPhone", web: "Browser" };

/** Every phone sends the name "Workspace mobile", so its kind says more. */
export const deviceName = ({ name, platform }: Device) =>
  (name !== "Workspace mobile" && name) || PLATFORM[platform] || "Device";

/** "Added 3 Oct. Last used today, 10:20 am" */
export function deviceDates({ createdAt, lastSeenAt }: Device, zone: string, now: Date): string {
  const added = createdAt ? instantDay(createdAt, zone, now) : "";
  const used = lastSeenAt ? daysAgo(lastSeenAt, zone, now) : "";
  return [added && `Added ${added}`, used && lastSeenAt && `Last used ${used}, ${clockWords(lastSeenAt)}`]
    .filter(Boolean)
    .join(". ");
}

export function DevicesScreen() {
  const w = useWorkspace();
  const scope = [client.generation, w.session?.user.id, w.company, w.foreground, w.policyEpoch].join(":");
  const list = useDevices({
    userId: w.session?.user.id,
    scope,
    foreground: w.foreground,
    thisDevice: w.device,
    auto: true,
  });
  const say = useMessage();
  const [chosen, setChosen] = useState<Device | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  const zone = deviceTimeZone("Asia/Kolkata");
  const now = new Date();
  const devices = list.devices
    ?.filter(({ active }) => active)
    .sort((a, b) => Number(b.thisPhone) - Number(a.thisPhone));

  async function signOut(device: Device) {
    setBusy(true);
    setProblem("");
    try {
      await list.signOut(device.id);
      setChosen(null);
      say({ kind: "done", title: "Device signed out", detail: `${deviceName(device)} must sign in again.` });
    } catch (error) {
      if (deviceChanged(error)) {
        setChosen(null);
        say({ kind: "info", title: "This device changed", detail: "The list is loaded again." });
      } else
        setProblem(
          (error as { code?: string }).code === "network"
            ? "We cannot reach Workplace. Check your internet, then try again."
            : (error as Error).message,
        );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageFrame
        page="/account/devices"
        title="My devices"
        testID="devices"
        contentStyle={devices?.length ? styles.content : undefined}
      >
        {list.error ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load your devices"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: list.readAgain }}
          />
        ) : !devices ? (
          <Loading label="Loading your devices" />
        ) : !devices.length ? (
          <ScreenState
            icon={icons.thisPhone}
            title="No other device"
            detail="Phones and browsers that are signed in to your account stand here."
          />
        ) : (
          <>
            {devices.map((device, index) => {
              const name = deviceName(device);
              return (
                <ListRow
                  key={device.id}
                  testID="device"
                  first={!index}
                  title={name}
                  second={device.thisPhone ? "This phone" : deviceDates(device, zone, now) || undefined}
                  lead={<IconBox icon={device.platform === "web" ? icons.internet : icons.thisPhone} />}
                  end={
                    <TextButton
                      label="Sign out"
                      spokenLabel={device.thisPhone ? "Sign out of this phone" : `Sign out ${name}`}
                      onPress={() => {
                        setProblem("");
                        if (device.thisPhone) setSigningOut(true);
                        else setChosen(device);
                      }}
                    />
                  }
                />
              );
            })}
            {devices.every(({ thisPhone }) => thisPhone) ? <Notice text="No other device is signed in." /> : null}
          </>
        )}
      </PageFrame>
      <ConfirmSheet
        open={!!chosen && !!devices}
        title={chosen ? `Sign out ${deviceName(chosen)}?` : "Sign out this device?"}
        detail="It is signed out in every company. Somebody must sign in again to use it."
        confirmLabel="Sign out"
        confirmIcon={icons.signOut}
        danger
        busy={busy}
        busyLabel="Signing out…"
        error={problem || undefined}
        onConfirm={() => {
          if (chosen && !busy) void signOut(chosen);
        }}
        onClose={() => setChosen(null)}
      />
      <SignOutSheet open={signingOut} onClose={() => setSigningOut(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingVertical: space.lg, gap: 0 },
});
