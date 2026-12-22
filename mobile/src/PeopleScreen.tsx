import {
  EmptyState,
  FilterBar,
  RecordCard,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import PeopleMembershipEditor from "./PeopleMembershipEditor";
import { useState } from "react";
import { FlatList } from "react-native";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { useWorkspace } from "./Workspace";
import Page from "./PeoplePage";
import { Action, ui } from "./ConnectUI";
import { PeopleField } from "./PeopleControls";
import { DirectCompanyRevocation } from "./DepartureHandover";
import { copy as copyStyle } from "./copy";
import { grantableRoles, InviteSheet, type Invitation } from "./Invitations";
import { usePeopleRead } from "./people";
import { peopleDirectory } from "./peopleDirectory";
import EmployeePasswordReset from "./EmployeePasswordReset";
import { workspaceRoleLabels } from "../../shared/workspaceNavigation";
import { ConnectPolicySheet } from "./ConnectPolicySheet";
import PeopleOrganization from "./PeopleOrganization";

export default function PeopleScreen({ userId }: { userId?: string }) {
  const w = useWorkspace();
  return <PeopleView key={JSON.stringify([w.company, w.session?.user.id, w.policyEpoch, userId])} userId={userId} />;
}

function PeopleView({ userId }: { userId?: string }) {
  const w = useWorkspace();
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [filters, setFilters] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [actions, setActions] = useState(false);
  const [membership, setMembership] = useState("");
  const [editing, setEditing] = useState(false);
  const [inviting, setInviting] = useState<string | null>(null);
  const [organization, setOrganization] = useState<"departments" | "reporting" | null>(null);
  const current = w.foreground && !!w.work;
  const admin =
    current && ["founder", "ceo", "admin"].includes(w.work?.me.role ?? "");
  const read = usePeopleRead<{ invitations: Invitation[] }>("/invitations?status=pending", admin);
  const directory = current && w.work
    ? peopleDirectory(w.work, admin ? read.data?.invitations ?? [] : [])
    : { rows: [], invitations: [] };
  const invitationStatus = admin && !read.ready ? (
    <StatusNotice tone={read.error ? "error" : "neutral"} action={read.error ?
      <Action title="Retry invitations" onPress={read.retry} /> : undefined}>
      {read.error ? "Directory incomplete. Invitations could not be loaded." : "Checking invitations…"}
    </StatusNotice>
  ) : null;

  if (userId) {
    const person = current
      ? w.work?.people.find((p) => p.id === userId)
      : undefined;
    return (
      <Page>
        {!person ? (
          <StatusNotice>
            {current
              ? "This person is unavailable in your current company."
              : "Checking current company access…"}
          </StatusNotice>
        ) : (
          <>
            <ScreenHeading
              title={person.name}
              description={[person.title, person.email]
                .filter(Boolean)
                .join(" · ")}
            />
            <Surface>
              <SectionHeading title="Company membership" />
              <Text style={ui.body}>
                {workspaceRoleLabels[person.role] ?? person.role}
                {person.active ? "" : " · Inactive"}
              </Text>
              <Text style={mobileUI.secondary}>{directory.rows.find((p) => !p.invited && p.id === userId)?.detail}</Text>
              {invitationStatus}
              {admin && grantableRoles(w.work!.me.role).includes(person.role) && (
                <Action
                  title="Edit company access"
                  primary
                  onPress={() => setEditing(true)}
                />
              )}
            </Surface>
            {admin && person.active && person.id !== w.session?.user.id &&
              grantableRoles(w.work!.me.role).includes(person.role) &&
              <EmployeePasswordReset key={person.email} person={person} />}
            {admin && (
              <Surface>
                <SectionHeading title="Departure and access" />
                <Action
                  title="Review company departure"
                  onPress={() =>
                    router.push({
                      pathname: "/people/departure/[id]",
                      params: { id: userId, company: w.company },
                    })
                  }
                />
                <DirectCompanyRevocation userId={userId} />
              </Surface>
            )}
            {admin && editing && grantableRoles(w.work!.me.role).includes(person.role) && (
              <PeopleMembershipEditor
                person={person}
                onClose={() => setEditing(false)}
              />
            )}
          </>
        )}
      </Page>
    );
  }

  const term = search.trim().toLowerCase();
  const filtered = !!(term || department || membership);
  const people = directory.rows.filter((p) =>
        (!department || p.departmentId === department) &&
        (!membership || p.status.toLowerCase() === membership) &&
        p.search.includes(term),
      );
  return (
    <Page scroll={false}>
      <FlatList
        data={people}
        keyExtractor={(person) => person.key}
        contentContainerStyle={mobileUI.listContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <Box style={copyStyle.stack}>
            <ScreenHeading
              title="People"
              action={admin && <Action title="Manage people" expanded={actions} onPress={() => setActions(!actions)} />}
            />
            {current && (
              <Box style={ui.row}>
                <Action variant="tertiary" title="Departments" onPress={() => setOrganization("departments")} />
                <Action variant="tertiary" title="Reporting lines" onPress={() => setOrganization("reporting")} />
              </Box>
            )}
            {current && (
              <PeopleField
                label="Search people"
                identifier
                value={search}
                onChange={setSearch}
              />
            )}
            {current && (
              <>
                <Action title={department || membership ? "People filters applied" : "People filters"}
                  expanded={filters} onPress={() => setFilters(!filters)} />
                {filters && (
                  <>
                    {!!w.work?.departments?.length && (
                      <FilterBar label="People department" value={department} onChange={setDepartment}
                        options={[{ value: "", label: "All departments" }, ...w.work.departments.map(({ id, name }) => ({
                          value: id, label: name,
                        }))]} />
                    )}
                    <FilterBar label="Membership status" value={membership} onChange={setMembership}
                      options={[{ value: "", label: "All people" }, { value: "active", label: "Active members" },
                        { value: "inactive", label: "Inactive members" }, ...(admin ? [
                          { value: "invited", label: "Invited" }, { value: "expired", label: "Expired" },
                        ] : [])]} />
                  </>
                )}
                {filtered && <Action title="Reset filters" onPress={() => {
                  setDepartment("");
                  setMembership("");
                  setSearch("");
                }} />}
                {invitationStatus}
              </>
            )}
            {admin && actions && (
              <Surface>
                <SectionHeading title="Membership actions" />
                <Action title="Connect policy" onPress={() => setPolicyOpen(true)} />
                <Box style={ui.row}>
                  <Action
                    title="Add person"
                    primary
                    onPress={() =>
                      router.push({
                        pathname: "/people/onboard",
                        params: { company: w.company },
                      })
                    }
                  />
                  <Action
                    title="Invite by email"
                    onPress={() => setInviting("")}
                  />
                  {w.work?.peopleBulkImportEnabled && (
                    <Action
                      title="Bulk import"
                      onPress={() =>
                        router.push({
                          pathname: "/people/import",
                          params: { company: w.company },
                        })
                      }
                    />
                  )}
                  <Action
                    title="Onboarding presets"
                    onPress={() =>
                      router.push({
                        pathname: "/people/presets",
                        params: { company: w.company },
                      })
                    }
                  />
                  <Action
                    title="Review access"
                    onPress={() =>
                      router.push({
                        pathname: "/people/reviews",
                        params: { company: w.company },
                      })
                    }
                  />
                </Box>
              </Surface>
            )}
            {current && people.length > 0 && (
              <SectionHeading title={filtered ? "Search results" : "Company directory"}
                description={`${people.length} of ${directory.rows.length} ${admin && !read.ready ? "members" : "people"}`} />
            )}
          </Box>
        }
        ListEmptyComponent={
          current ? (admin && !read.ready ? undefined : (
            <EmptyState
              title={filtered ? "No people match your filters" : "No people to show"}
              description={
                filtered
                  ? "Change the department, status, name, employee ID or email."
                  : "Current company members will appear here."
              }
            />
          )) : (
            <StatusNotice>Checking current company access…</StatusNotice>
          )
        }
        renderItem={({ item: person }) => {
          return (
            <RecordCard
              title={person.name}
              label={`${person.name} · ${person.status} · ${person.detail}`}
              accessibilityHint={person.invited ? "Manage invitation" : "Open profile"}
              detail={person.detail}
              status={person.status}
              onPress={() => person.invited ? setInviting(person.id) :
                router.push({
                  pathname: "/people/[id]",
                  params: { id: person.id, company: w.company },
                })
              }
            />
          );
        }}
      />
      {current && organization && <PeopleOrganization mode={organization} directory={directory}
        invitationStatus={invitationStatus} onClose={() => setOrganization(null)} />}
      {admin && policyOpen && <ConnectPolicySheet company={w.company}
        nameOf={id => directory.rows.find(person => !person.invited && person.id === id)?.name} onClose={() => setPolicyOpen(false)} />}
      {admin && inviting !== null && <InviteSheet invitationId={inviting}
        onClose={() => { setInviting(null); read.retry(); }} />}
    </Page>
  );
}
