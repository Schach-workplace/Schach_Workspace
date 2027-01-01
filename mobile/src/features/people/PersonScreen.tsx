// M11-T09.5: the page of one person: message and calls, the facts, the hours of this week and the open tasks.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { workspaceRoleLabels } from "../../../../shared/workspaceNavigation";
import { Avatar } from "../../ui/Avatar";
import { FactRow } from "../../ui/FactRow";
import { IconBox } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../ui/loadMore";
import { MenuRow } from "../../ui/MenuRow";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { StatusWord } from "../../ui/StatusWord";
import { TextButton } from "../../ui/TextButton";
import { avatar, border, color, space, text } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { useTextSize } from "../../ui/useMotion";
import { ConsentSheet } from "../calls/incoming/ConsentSheet";
import { usePeerPresence } from "../chat/details/usePeerPresence";
import { presenceWords } from "../chat/logic/presenceWords";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { mayEndAccess } from "./access/accessRules";
import { usePerson, type Contact } from "./usePerson";

export type PersonScreenProps = { id: string };

const CONTACT: Record<Contact, { label: string; icon: AppIcon; busy: string; spoken: (name: string) => string }> = {
  message: { label: "Message", icon: icons.chat, busy: "Opening…", spoken: (name) => `Message ${name}` },
  audio: { label: "Call", icon: icons.call, busy: "Calling…", spoken: (name) => `Call ${name}` },
  video: { label: "Video", icon: icons.cameraOn, busy: "Calling…", spoken: (name) => `Video call with ${name}` },
};
const FIRST_TASKS = 10;

export function PersonScreen({ id }: PersonScreenProps) {
  const { large } = useTextSize();
  const { company, session, work } = useWorkspace();
  const { ready, person, self, row, hours, tasks, contacts, start, busy, consent, rights } = usePerson(id);
  const [allTasks, setAllTasks] = useState(false);
  const steps = useRowsInSteps(tasks); // after "Show all"
  const seen = presenceWords(usePeerPresence(company, person?.active && !self ? id : undefined), new Date());

  if (!person || !row)
    return (
      <PageFrame page="/people/[id]" id={id} title="Person" offlineTitle="This page needs internet">
        {ready ? (
          <ScreenState
            icon={icons.lock}
            title="You cannot see this person"
            detail="The person is not in your company, or you have no access."
            action={{
              label: "Back to People",
              onPress: () => router.dismissTo({ pathname: "/people", params: { company } }),
            }}
          />
        ) : (
          <Loading label="Loading the person" />
        )}
      </PageFrame>
    );

  const { name } = person;
  // Nobody is handed over twice, and only a platform admin closes a whole account
  const ends = person.active && mayEndAccess(work?.me, person);
  const leaves = ends || (!!session?.user.isPlatformAdmin && !self);
  const facts: { icon: AppIcon; label: string; value: string | null | undefined }[] = [
    { icon: icons.email, label: "Email", value: person.email },
    { icon: icons.workload, label: "This week", value: hours },
    { icon: icons.security, label: "Role", value: workspaceRoleLabels[person.role] ?? person.role },
    { icon: icons.place, label: "Department", value: row.department },
    { icon: icons.person, label: "Reports to", value: row.managerName },
    {
      icon: icons.time,
      label: "Hours a week",
      value: person.capacityHours ? String(person.capacityHours) : null,
    },
    { icon: icons.tag, label: "Employee ID", value: person.employeeId },
  ];
  const shown = allTasks ? steps.rows : tasks.slice(0, FIRST_TASKS);

  return (
    <PageFrame
      page="/people/[id]"
      id={id}
      title={name}
      subtitle={row.title}
      offlineTitle="This page needs internet"
      testID="person-page"
    >
      <View style={styles.top}>
        <Avatar person={person} size={avatar.person} decorative />
        <Text style={styles.name}>{self ? `${name} (you)` : name}</Text>
        <Text style={styles.title}>{row.title}</Text>
        {seen ? (
          <Text style={styles.title} testID="person-last-seen">
            {seen}
          </Text>
        ) : null}
        {person.active ? null : (
          <View style={styles.status}>
            <StatusWord of="inactive" withIcon />
          </View>
        )}
      </View>

      {contacts.length ? (
        <View style={styles.contacts}>
          {contacts.map((what) => {
            const { label, icon, busy: busyLabel, spoken } = CONTACT[what];
            return (
              <Tile
                key={what}
                kind="action"
                icon={icon}
                label={busy === what ? busyLabel : label}
                spokenLabel={busy === what ? busyLabel : spoken(name)}
                style={[styles.contact, large && styles.wideContact]}
                testID={`person-${what}`}
                onPress={() => start(what)}
              />
            );
          })}
        </View>
      ) : null}

      <View style={[styles.facts, !contacts.length && styles.apart]}>
        {facts.map(({ icon, label, value }) =>
          value ? <FactRow key={label} check icon={icon} label={label} value={value} /> : null,
        )}
      </View>

      <SectionTitle title="Working on" />
      {tasks.length ? (
        <>
          {shown.map((task, at) => (
            <ListRow
              key={task.id}
              title={task.title}
              second={task.why}
              lead={<IconBox icon={icons.tasks} />}
              first={at === 0}
              testID="person-task"
              onPress={() => router.push({ pathname: "/task/[id]", params: { id: task.id, company } })}
            />
          ))}
          {allTasks ? (
            <LoadMore more={steps.more} load={steps.showMore} testID="person-tasks-more" />
          ) : shown.length < tasks.length ? (
            <View style={styles.more}>
              <TextButton
                label={`Show all ${tasks.length}`}
                spokenLabel={`Show all ${tasks.length} open tasks`}
                onPress={() => setAllTasks(true)}
              />
            </View>
          ) : null}
        </>
      ) : (
        <Text style={styles.none}>No open tasks that you can see.</Text>
      )}

      {rights.access || leaves ? (
        <>
          <SectionTitle title="Access" />
          <View style={styles.manage}>
            {rights.access ? (
              <MenuRow
                icon={icons.account}
                label="Change access"
                detail={person.active ? "Role, department, manager, password link" : "Also brings the person back"}
                testID="person-access"
                onPress={() => router.push({ pathname: "/people/access/[id]", params: { id, company } })}
              />
            ) : null}
            {leaves ? (
              <MenuRow
                icon={icons.removedPerson}
                label="Person leaves"
                detail={ends ? "Hand over the work, or stop the access" : "Close the account"}
                danger
                testID="person-leaves"
                onPress={() => router.push({ pathname: "/people/departure/[id]", params: { id, company } })}
              />
            ) : null}
          </View>
        </>
      ) : null}

      <ConsentSheet {...consent} />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  top: {
    paddingTop: space.block,
    paddingHorizontal: space.lg,
    paddingBottom: space.fields,
    alignItems: "center",
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  name: { ...text.detailName, color: color.ink, textAlign: "center", marginTop: space.md },
  title: { ...text.longText, color: color.sub, textAlign: "center", marginTop: space.xxs },
  status: { marginTop: space.snug },
  contacts: {
    paddingVertical: space.wide,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.near,
  },
  contact: { flexGrow: 1, flexBasis: 90 }, // three in a line
  wideContact: { flexBasis: 130 }, // with large text two in a line, the last one goes under
  facts: { borderTopWidth: border.line, borderTopColor: color.line },
  apart: { marginTop: space.wide },
  more: { paddingHorizontal: space.lg, alignItems: "flex-start" },
  none: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.lg },
  manage: { borderBottomWidth: border.line, borderBottomColor: color.line, marginBottom: space.xl },
});
