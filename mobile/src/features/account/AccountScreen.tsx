// M11-T05: My account. It only links: every setting has its own page.
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { storageUsedText } from "../../../../shared/communication/storage";
import { workspaceRoleLabels } from "../../../../shared/workspaceNavigation";
import { client } from "../../client";
import { Avatar } from "../../ui/Avatar";
import { Button } from "../../ui/Button";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { avatar, border, color, space, text } from "../../ui/theme";
import { SignOutSheet } from "../more/SignOutSheet";
import { openLegalPage, type LegalPage } from "../safety/legalPages";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { EmailStatus } from "./useChangeEmail";

type Setting<T> = T | "loading" | "failed";
export type AccountSettings = {
  twoStep: Setting<{ enabled: boolean; configured: boolean }>;
  email: Setting<Pick<EmailStatus, "enabled">>;
  storage?: Setting<{ usedBytes: number; limitBytes: number }>;
};
const unread: AccountSettings = { twoStep: "loading", email: "loading", storage: "loading" };

/** Which rows show, and what they say. */
export function accountRows({ twoStep, email, storage = "loading" }: AccountSettings) {
  return {
    /** The second line of Two-step sign-in. null: the server is not set up for it, so there is no row. */
    twoStep:
      twoStep === "loading" ? "Checking…"
      : twoStep === "failed" ? "Not loaded"
      : twoStep.enabled ? "On"
      : twoStep.configured ? "Off"
      : null,
    storage: storage === "loading" ? "Checking…" : storage === "failed" ? "Files, recordings and meeting notes" : storageUsedText(storage),
    changeEmail: typeof email === "object" && email.enabled,
    /** Decision of the owner: always visible, so the row promises no choice. */
    lastSeen: "Always on in your company",
    failed: twoStep === "failed" || email === "failed",
  };
}

/** Read again each time the page comes to the front: the pages behind the rows change these settings. */
function useAccountSettings(foreground: boolean, company: string) {
  const [settings, setSettings] = useState(unread);
  const round = useRef(0);
  const read = useCallback(() => {
    round.current += 1;
    const mine = round.current;
    const load = async <K extends keyof AccountSettings>(name: K, path: string) => {
      const value = await client
        .request<Exclude<AccountSettings[K], string | undefined>>(path)
        .catch(() => "failed" as const);
      if (round.current === mine) setSettings((old) => ({ ...old, [name]: value }));
    };
    void load("twoStep", "/auth/mfa");
    void load("email", "/auth/email");
    if (company) void load("storage", `/companies/${encodeURIComponent(company)}/storage`);
  }, [company]);
  useFocusEffect(
    useCallback(() => {
      if (!foreground) return;
      read();
      return () => {
        round.current += 1;
      };
    }, [foreground, read]),
  );
  return {
    settings,
    readAgain: () => {
      setSettings(unread);
      read();
    },
  };
}

// Another person, company or right: everything is read again
export function AccountScreen() {
  const w = useWorkspace();
  return <AccountPage key={[client.generation, w.session?.user.id, w.company, w.policyEpoch].join(":")} />;
}

type RowPage =
  | "/account/delete" | "/account/storage" | "/account/password" | "/account/email" | "/account/two-step" | "/account/devices"
  | "/call-setup" | "/last-seen" | "/notification-settings";

function AccountPage() {
  const w = useWorkspace();
  const { settings, readAgain } = useAccountSettings(w.foreground, w.company);
  const [signingOut, setSigningOut] = useState(false);
  const rows = accountRows(settings);
  const say = useMessage();

  const user = w.session?.user;
  const me = w.foreground ? w.work?.me : undefined;
  const name = me?.name || user?.name || "";
  const email = user?.email || me?.email;
  const role = me ? (workspaceRoleLabels[me.role] ?? me.role) : "";

  const open = (pathname: RowPage) => () => router.push({ pathname, params: { company: w.company } });
  const read = (page: LegalPage) => async () => {
    if (!(await openLegalPage(page))) say({ kind: "failed", title: "The page did not open" });
  };

  return (
    <>
      <PageFrame
        page="/account"
        title="My account"
        subtitle={[name, role].filter(Boolean).join(", ") || undefined}
        testID="account-page"
      >
        <View style={styles.person}>
          <Avatar person={{ id: user?.id ?? "", name }} size={avatar.detail} decorative />
          <Text style={styles.name}>{name}</Text>
          <View style={styles.emailLine}>
            {email ? <Text style={styles.email}>{email}</Text> : null}
            {rows.changeEmail ? (
              <TextButton
                label="Change"
                spokenLabel="Change email"
                onPress={open("/account/email")}
                style={styles.change}
                testID="account-change-email"
              />
            ) : null}
          </View>
        </View>

        <SectionTitle title="Storage" />
        <ListRow
          first
          title="My storage"
          second={rows.storage}
          lead={<IconBox icon={icons.document} />}
          onPress={open("/account/storage")}
          testID="account-storage"
        />

        <SectionTitle title="Security" />
        {rows.failed ? (
          <View style={styles.notice}>
            <Notice
              kind="red"
              text="Some settings did not load."
              action={{ label: "Try again", spokenLabel: "Try again. Load the settings", onPress: readAgain }}
            />
          </View>
        ) : null}
        <ListRow
          first
          title="Change password"
          second="Signs out your other devices"
          lead={<IconBox icon={icons.password} />}
          onPress={open("/account/password")}
          testID="account-password"
        />
        {rows.twoStep === null ? null : (
          <ListRow
            title="Two-step sign-in"
            second={rows.twoStep}
            lead={<IconBox icon={icons.security} />}
            onPress={open("/account/two-step")}
            testID="account-two-step"
          />
        )}
        <ListRow
          title="My devices"
          second="Where you are signed in"
          lead={<IconBox icon={icons.thisPhone} />}
          onPress={open("/account/devices")}
          testID="account-devices"
        />
        <ListRow
          title="This phone"
          second="Calls, camera and microphone"
          lead={<IconBox icon={icons.thisPhone} />}
          onPress={open("/call-setup")}
          testID="account-this-phone"
        />

        <SectionTitle title="Privacy" />
        <ListRow
          first
          title="Last seen and online"
          second={rows.lastSeen}
          lead={<IconBox icon={icons.review} />}
          onPress={open("/last-seen")}
          testID="account-last-seen"
        />
        <ListRow
          title="Privacy policy"
          second="Which data the app uses, and why"
          lead={<IconBox icon={icons.security} />}
          onPress={() => void read("privacy")()}
          testID="account-privacy-policy"
        />
        <ListRow
          title="Terms of use"
          second="The rules for everybody"
          lead={<IconBox icon={icons.document} />}
          onPress={() => void read("terms")()}
          testID="account-terms"
        />

        <SectionTitle title="Alerts" />
        <ListRow
          first
          title="Notifications"
          second="Quiet hours, sounds and mentions"
          lead={<IconBox icon={icons.inbox} />}
          onPress={open("/notification-settings")}
          testID="account-notifications"
        />

        <View style={styles.end}>
          <Button
            label="Sign out"
            icon={icons.signOut}
            onPress={() => setSigningOut(true)}
            style={styles.signOut}
            testID="account-sign-out"
          />
          <TextButton
            label="Delete my account"
            onPress={open("/account/delete")}
            style={styles.deletes}
            testID="account-delete"
          />
        </View>
      </PageFrame>
      <SignOutSheet open={signingOut} onClose={() => setSigningOut(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  person: {
    alignItems: "center",
    paddingTop: space.xl + space.xxs, // 22 in the design
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  name: { ...text.detailName, color: color.ink, marginTop: space.md, textAlign: "center" },
  emailLine: {
    maxWidth: "100%",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    columnGap: space.near,
  },
  email: { ...text.note, color: color.sub, flexShrink: 1, textAlign: "center" },
  // The area to press is higher than its word: the email keeps its place in the design
  change: { marginVertical: -space.near },
  notice: { paddingHorizontal: space.lg, paddingBottom: space.md },
  end: {
    paddingTop: space.xl + space.xxs, // 22 in the design
    paddingHorizontal: space.lg,
    paddingBottom: space.block + space.xxs, // 26 in the design
  },
  signOut: { alignSelf: "center" },
  deletes: { alignSelf: "center", marginTop: space.md },
});
