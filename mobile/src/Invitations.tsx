import { confirmAction } from "./confirmAction";
import { signOutConfirmation } from "../../shared/auth/confirmation";
import { workspaceRoleLabels as roleNames } from "../../shared/workspaceNavigation";
import { useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { SafeAreaView } from "react-native-safe-area-context";
import { Action, Sheet, ui } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import { colors, metrics } from "./mobileTheme";
import { usePalette } from "./design/theme";
import { useWorkspace } from "./Workspace";
import { EmptyState, ScreenHeading, StatusNotice } from "./MobileUI";
import { useActionNotice, useFeedback } from "./feedback";
import { PeopleField } from "./PeopleControls";
import { capacityValid } from "./peopleCapacity";
import { usePeopleRead } from "./people";
import { useExecutionGuard } from "./execution";

export interface Invitation {
  id: string;
  email: string;
  role: string;
  title: string;
  invitedByName: string;
  status: string;
  expiresAt: string;
  companyId?: string;
  companyName?: string;
  departmentId?: string;
  employeeId?: string;
  employeeName?: string;
  capacityHours?: number;
}
const rankOf: Record<string, number> = {
  founder: 7,
  ceo: 6,
  admin: 5,
  head: 4,
  manager: 3,
  finance: 3,
  member: 2,
  viewer: 1,
};
export function grantableRoles(role: string) {
  return Object.keys(rankOf).filter(
    (r) =>
      rankOf[r] <= (rankOf[role] ?? 0) &&
      (r !== "founder" || role === "founder"),
  );
}
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });

/** Pending invitations for the signed-in account with accept/decline. */
export function MyInvitations({ empty }: { empty?: string }) {
  const w = useWorkspace();
  const [rows, setRows] = useState<Invitation[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const load = () => {
    setReading(true);
    setReadError(false);
    setAttempt((value) => value + 1);
  };
  useEffect(() => {
    let live = true;
    void client
      .request<{ invitations: Invitation[] }>("/invitations")
      .then((r) => live && setRows(r.invitations ?? []))
      .catch(() => {
        if (live) {
          setRows([]);
          setReadError(true);
        }
      })
      .finally(() => live && setReading(false));
    return () => {
      live = false;
    };
  }, [attempt]);
  if (!rows.length) {
    if (!empty) return null;
    if (reading) return <StatusNotice>Checking your invitations…</StatusNotice>;
    if (readError)
      return (
        <StatusNotice
          tone="error"
          action={<Action title="Retry invitations" onPress={load} />}
        >
          Unable to check invitations.
        </StatusNotice>
      );
    return <EmptyState title="No pending invitations" description={empty} />;
  }
  return (
    <Box style={[copyStyle.stack, { marginBottom: 8 }]}>
      <Text style={ui.title} accessibilityRole="header">
        {rows.length === 1
          ? "You have an invitation"
          : `You have ${rows.length} invitations`}
      </Text>
      {rows.map((i) => (
        <Box key={i.id} style={card}>
          <Text style={ui.name}>{i.companyName}</Text>
          <Text style={ui.subtitle}>
            {(i.invitedByName || "Company leadership") +
              " invited you as " +
              (roleNames[i.role] ?? i.role) +
              (i.title ? " · " + i.title : "") +
              ". Expires " +
              day(i.expiresAt) +
              "."}
          </Text>
          <Box style={ui.row}>
            <Action
              title="Decline"
              disabled={!!busy || reading}
              onPress={() => {
                setBusy(i.id);
                setError("");
                void client
                  .request(`/invitations/${i.id}/decline`, "POST", {})
                  .catch((e: Error) => setError(e.message))
                  .finally(() => {
                    setBusy("");
                    void load();
                  });
              }}
            />
            <Action
              primary
              title={busy === i.id ? "Joining…" : "Accept and join"}
              disabled={!!busy || reading}
              onPress={() => {
                setBusy(i.id);
                setError("");
                void client
                  .request(`/invitations/${i.id}/accept`, "POST", {})
                  .then(() => w.reloadSession(i.companyId))
                  .catch((e: Error) => setError(e.message))
                  .finally(() => {
                    setBusy("");
                    void load();
                  });
              }}
            />
          </Box>
        </Box>
      ))}
      {!!error && (
        <Text style={ui.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </Box>
  );
}

/** Shown instead of the tabs for an account that belongs to no company. */
export function NoCompanyScreen() {
  const palette = usePalette();
  const w = useWorkspace();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: palette.surface }}>
      <ScrollView
        contentContainerStyle={{ padding: metrics.gutter, gap: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        <ScreenHeading
          title="Join a company"
          description="Accept an invitation to open its workspace."
        />
        <MyInvitations empty="Ask your company administrator to invite this email address." />
        <Action
          title="Sign out"
          onPress={async () => {
            if (await confirmAction(signOutConfirmation)) {
              await w.signOut().catch((e) => w.setError(e.message));
            }
          }}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

/** Leadership sheet to invite by email and manage pending invitations. */
export function InviteSheet({ onClose, invitationId }: { onClose: () => void; invitationId?: string }) {
  const w = useWorkspace();
  const me = w.work!.me;
  const roles = grantableRoles(me.role);
  const read = usePeopleRead<{ invitations: Invitation[]; available: boolean }>(
    "/invitations?status=pending", ["founder", "admin", "ceo"].includes(me.role),
    undefined, { refreshOnWorkspaceUpdate: false },
  );
  const rows = read.data?.invitations ?? [];
  const available = read.ready && read.data?.available;
  const guard = useExecutionGuard("company-invitations");
  const inFlight = useRef(false);
  const [email, setEmail] = useState("");
  const [title, setTitle] = useState("");
  const [capacityInput, setCapacity] = useState("40");
  const validHours = capacityValid({ capacityInput });
  const [role, setRole] = useState(
    roles.includes("member") ? "member" : (roles[0] ?? ""),
  );
  const [department, setDepartment] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useActionNotice();
  const feedback = useFeedback();
  const company = w.company;
  const run = (key: string, path: string, body: unknown, done: string) => {
    if (inFlight.current || !read.ready) return Promise.resolve(false);
    inFlight.current = true;
    const current = guard();
    setBusy(key);
    setError("");
    setNotice("");
    return client
      .request(path, "POST", body)
      .then(() => {
        if (!current()) return false;
        setNotice(done);
        return true;
      })
      .catch((e: Error) => {
        if (!current()) return false;
        setError(e.message);
        feedback(e.message, "error");
        return false;
      })
      .finally(() => {
        inFlight.current = false;
        setBusy("");
        if (current()) read.retry();
      });
  };
  const pending = rows.filter(
    (r) => (!invitationId || r.id === invitationId) && (r.status === "pending" || r.status === "expired"),
  );
  return (
    <Sheet keyboard title={invitationId ? "Manage invitation" : "Invite by email"} onClose={onClose} busy={!!busy}>
      {read.loading && <StatusNotice>Checking invitations…</StatusNotice>}
      {!!read.error && <StatusNotice tone="error" action={<Action title="Retry invitations" onPress={read.retry} />}>
        Invitations could not be loaded.
      </StatusNotice>}
      {read.ready && !available && (
        <Text style={copyStyle.text}>
          Email is not configured on this server yet, so invitations cannot be
          sent. Use Add person meanwhile.
        </Text>
      )}
      {!invitationId && <>
      <Text style={ui.subtitle}>
        They join only after accepting. Existing accounts accept after signing
        in; others create their account from the email. Invitations expire after
        14 days.
      </Text>
      <Text style={ui.name}>Email address</Text>
      <TextInput
        style={ui.input}
        accessibilityLabel="Email address"
        placeholder="name@company.com"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        editable={!busy}
        value={email}
        onChangeText={setEmail}
      />
      <PeopleField label="Job title" value={title} disabled={!!busy} onChange={setTitle} />
      <PeopleField label="Weekly capacity (hours)" value={capacityInput} numeric disabled={!!busy} onChange={setCapacity} />
      {!validHours && <StatusNotice tone="error">Enter complete weekly hours from 0 to 168.</StatusNotice>}
      <Text style={ui.name}>Role</Text>
      <Box style={ui.row}>
        {roles.map((r) => (
          <Action
            key={r}
            title={roleNames[r]}
            selected={role === r}
            disabled={!!busy}
            onPress={() => setRole(r)}
          />
        ))}
      </Box>
      <Text style={ui.name}>Department</Text>
      <Box style={ui.row}>
        <Action
          title="No department"
          selected={!department}
          disabled={!!busy}
          onPress={() => setDepartment("")}
        />
        {w.work!.departments.map((d) => (
          <Action
            key={d.id}
            title={d.name}
            selected={department === d.id}
            disabled={!!busy}
            onPress={() => setDepartment(d.id)}
          />
        ))}
      </Box>
      <Action
        primary
        title={busy === "new" ? "Sending…" : "Send invitation"}
        disabled={!available || !!busy || !email.trim() || !role || !validHours}
        onPress={() => {
          const to = email.trim();
          void run(
            "new",
            `/companies/${company}/invitations`,
            { email: to, role, departmentId: department, title: title.trim(), capacityHours: Number(capacityInput) },
            "Invitation emailed to " + to + ".",
          ).then((ok) => {
            if (ok) {
              setEmail("");
              setTitle("");
            }
          });
        }}
      />
      </>}
      {!!notice && (
        <Text style={copyStyle.text} accessibilityRole="alert">
          {notice}
        </Text>
      )}
      {!!error && (
        <Text style={ui.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <Text style={ui.title}>Waiting for an answer</Text>
      {read.ready && !pending.length && (
        <Text style={copyStyle.text}>{invitationId ? "This invitation is no longer pending." : "No invitations are waiting."}</Text>
      )}
      {pending.map((i) => (
        <Box key={i.id} style={card}>
          <Text style={ui.name}>{i.employeeName || i.email}</Text>
          {!!i.employeeName && <Text style={ui.body}>{i.email}</Text>}
          <Text style={ui.subtitle}>Employee ID {i.employeeId || "not assigned"} · Invited by {i.invitedByName || "company leadership"}</Text>
          <Text style={ui.subtitle}>
            {(roleNames[i.role] ?? i.role) +
              " · " +
              (i.status === "expired"
                ? "Expired"
                : "Expires " + day(i.expiresAt))}
          </Text>
          <Box style={ui.row}>
            <Action
              title="Send again"
              disabled={!available || !!busy}
              onPress={() =>
                void run(
                  i.id,
                  `/companies/${company}/invitations/${i.id}/resend`,
                  {},
                  "Invitation sent again to " + i.email + ".",
                )
              }
            />
            {i.status === "pending" && (
              <Action
                title="Withdraw"
                disabled={!!busy}
                onPress={async () => {
                  const current = guard();
                  if (
                    !(await confirmAction({
                      title: "Withdraw this invitation?",
                      description: `${i.email} will no longer be able to join using this invitation link.`,
                      confirmLabel: "Withdraw invitation",
                    }))
                  )
                    return;
                  if (!current()) return;
                  await run(
                    i.id,
                    `/companies/${company}/invitations/${i.id}/revoke`,
                    {},
                    "Invitation withdrawn.",
                  );
                }}
              />
            )}
          </Box>
        </Box>
      ))}
    </Sheet>
  );
}

const card = {
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: metrics.radius,
  padding: 14,
  gap: 8,
  backgroundColor: colors.surface,
} as const;
