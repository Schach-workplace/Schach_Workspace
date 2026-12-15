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
import { InviteSheet } from "./Invitations";
import { workspaceRoleLabels } from "../../shared/workspaceNavigation";
import PeopleOrganization from "./PeopleOrganization";

export default function PeopleScreen({ userId }: { userId?: string }) {
  const w = useWorkspace();
  return <PeopleView key={JSON.stringify([w.company, w.session?.user.id, w.policyEpoch, userId])} userId={userId} />;
}

function PeopleView({ userId }: { userId?: string }) {
  const w = useWorkspace();
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [membership, setMembership] = useState("");
  const [editing, setEditing] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [organization, setOrganization] = useState<"departments" | "reporting" | null>(null);
  const current = w.foreground && !!w.work;
  const admin =
    current && ["founder", "ceo", "admin"].includes(w.work?.me.role ?? "");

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
              {admin && (
                <Action
                  title="Edit company access"
                  primary
                  onPress={() => setEditing(true)}
                />
              )}
            </Surface>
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
            {admin && editing && (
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
  const people = current
    ? (w.work?.people ?? []).filter((p) =>
        (!department || p.departmentId === department) &&
        (!membership || p.active === (membership === "active")) &&
        [p.name, p.email, p.title, workspaceRoleLabels[p.role] ?? p.role]
          .filter(Boolean).join(" ").toLowerCase().includes(term),
      )
    : [];
  return (
    <Page scroll={false}>
      <FlatList
        data={people}
        keyExtractor={(person) => person.id}
        contentContainerStyle={mobileUI.listContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <Box style={copyStyle.stack}>
            <ScreenHeading
              title="People"
              description="Find a teammate or manage company access."
            />
            {current && (
              <Box style={ui.row}>
                <Action title="Departments" onPress={() => setOrganization("departments")} />
                <Action title="Reporting lines" onPress={() => setOrganization("reporting")} />
              </Box>
            )}
            {current && (
              <PeopleField
                label="Search people"
                value={search}
                onChange={setSearch}
              />
            )}
            {current && (
              <>
                {!!w.work?.departments?.length && (
                  <FilterBar label="People department" value={department} onChange={setDepartment}
                    options={[{ value: "", label: "All departments" }, ...w.work.departments.map(({ id, name }) => ({
                      value: id, label: name,
                    }))]} />
                )}
                <FilterBar label="Membership status" value={membership} onChange={setMembership}
                  options={[{ value: "", label: "All members" }, { value: "active", label: "Active members" },
                    { value: "inactive", label: "Inactive members" }]} />
              </>
            )}
            {admin && (
              <Surface>
                <SectionHeading title="Membership actions" />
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
                    onPress={() => setInviting(true)}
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
              <SectionHeading title={term ? "Search results" : "Company directory"} />
            )}
          </Box>
        }
        ListEmptyComponent={
          current ? (
            <EmptyState
              title={term ? "No people match your search" : "No people to show"}
              description={
                term
                  ? "Try a different name or email address."
                  : "Current company members will appear here."
              }
              action={
                term ? (
                  <Action title="Clear search" onPress={() => setSearch("")} />
                ) : undefined
              }
            />
          ) : (
            <StatusNotice>Checking current company access…</StatusNotice>
          )
        }
        renderItem={({ item: person }) => {
          const role = workspaceRoleLabels[person.role] ?? person.role;
          return (
            <RecordCard
              title={person.name}
              label={`${person.name} · ${role}${person.active ? "" : " · Inactive"}`}
              detail={[person.title, role].filter(Boolean).join(" · ")}
              status={person.active ? undefined : "Inactive"}
              onPress={() =>
                router.push({
                  pathname: "/people/[id]",
                  params: { id: person.id, company: w.company },
                })
              }
            />
          );
        }}
      />
      {current && organization && <PeopleOrganization mode={organization} onClose={() => setOrganization(null)} />}
      {admin && inviting && <InviteSheet onClose={() => setInviting(false)} />}
    </Page>
  );
}
