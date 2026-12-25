// No drawing: follows People
// M11-T10.2: the departments, and who reports to whom. Everybody may read; the company leaders change a department.
// The other list opens directly with /people/departments?show=reporting.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { FloatingButton, useFloatingSpace } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { StatusWord } from "../../../ui/StatusWord";
import { avatar, border, color, radius, size, space } from "../../../ui/theme";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { DepartmentSheet } from "./DepartmentSheet";
import { headWords, managerWords, peopleWords } from "./departmentWords";
import { reportingLines, useDepartments, type DirectoryRow } from "./useDepartments";

type Show = "departments" | "reporting";
type Line = { key: string; person?: DirectoryRow; title?: string; first?: boolean };

const keyOf = ({ key }: Line) => key;

export function DepartmentsScreen() {
  const underButton = { paddingBottom: useFloatingSpace() };
  const { show: asked } = useLocalSearchParams<{ show?: string }>();
  const { company, error, refresh } = useWorkspace();
  const list = useDepartments();
  const { work, leader, departments, rows, invited } = list;
  const [show, setShow] = useState<Show>(asked === "reporting" ? "reporting" : "departments");
  // A link can come while the page is open already
  const [followed, setFollowed] = useState(asked);
  if (asked !== followed) {
    setFollowed(asked);
    if (asked) setShow(asked === "reporting" ? "reporting" : "departments");
  }
  const [open, setOpen] = useState<string | null>(null); // the id, or "new"
  const department = departments.find(({ id }) => id === open);

  // Sections of a long list, without their own scroll: the title is a line like the others
  const lines: Line[] = reportingLines(rows)
    .map(({ key, people }) => ({ key, people, title: managerWords(people[0]) }))
    .sort((a, b) => Number(a.title === "No manager") - Number(b.title === "No manager") || a.title.localeCompare(b.title))
    .flatMap(({ key, people, title }) => [
      { key: `manager:${key}`, title },
      ...[...people]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((person, index) => ({ key: person.key, person, first: index === 0 })),
    ]);

  const head = (
    <View style={styles.head}>
      <ChoiceSwitch
        label="What to show"
        options={[
          { value: "departments", label: "Departments" },
          { value: "reporting", label: "Reporting lines" },
        ]}
        value={show}
        onChange={setShow}
      />
      {invited.state === "failed" ? (
        <Notice
          kind="red"
          text="The invited people could not be loaded."
          action={{ label: "Try again", onPress: invited.retry }}
        />
      ) : null}
    </View>
  );
  const listStyle = [styles.list, leader && show === "departments" && underButton];

  return (
    <PageFrame
      page="/people/departments"
      title="Departments"
      offlineTitle="Departments need internet"
      scroll={false}
      testID="departments-page"
      floating={
        leader && show === "departments" ? (
          <FloatingButton
            main={{
              label: "New",
              spokenLabel: "New department",
              icon: icons.add,
              testID: "departments-new",
              onPress: () => setOpen("new"),
            }}
          />
        ) : undefined
      }
    >
      {!work ? (
        error ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load the departments"
            detail="Check your internet, then try again."
            action={{
              label: "Try again",
              icon: icons.retry,
              onPress: () => void refresh().catch(() => undefined), // the page keeps its error state
            }}
          />
        ) : (
          <Loading label="Loading the departments" />
        )
      ) : show === "departments" ? (
        <FlatList
          key="departments"
          style={styles.fill}
          data={departments}
          keyExtractor={({ id }) => id}
          initialNumToRender={12}
          contentContainerStyle={listStyle}
          ListHeaderComponent={head}
          renderItem={({ item, index }) => {
            const headName = headWords(item, work.people);
            const count = rows.filter(
              ({ departmentId, status }) => departmentId === item.id && status === "Active",
            ).length;
            const second = [
              headName === "No head yet" ? headName : `Head: ${headName}`,
              list.everybody && peopleWords(count),
            ]
              .filter(Boolean)
              .join(", ");
            return (
              <ListRow
                title={item.name}
                second={second}
                lead={<View style={[styles.dot, { backgroundColor: item.color ?? color.sub }]} />}
                first={index === 0}
                spokenLabel={`${item.name}, ${second}`}
                testID="department-row"
                onPress={() => setOpen(item.id)}
              />
            );
          }}
          ListEmptyComponent={
            <ScreenState
              icon={icons.place}
              title="No departments yet"
              detail={leader ? "Make the first one with New." : "The company leaders make them."}
            />
          }
        />
      ) : (
        <FlatList
          key="reporting"
          style={styles.fill}
          data={lines}
          keyExtractor={keyOf}
          initialNumToRender={12}
          contentContainerStyle={listStyle}
          ListHeaderComponent={head}
          renderItem={({ item: { title, person, first } }) =>
            person ? (
              <ListRow
                title={person.name}
                second={person.title}
                lead={<Avatar person={person} size={avatar.people} decorative />}
                trail={
                  person.invited ? (
                    <StatusWord of={person.status === "Expired" ? "expired" : "invited"} withIcon />
                  ) : undefined
                }
                spokenLabel={[person.name, person.title, person.invited && person.status].filter(Boolean).join(", ")}
                first={first}
                testID="reporting-person"
                onPress={
                  person.invited
                    ? undefined
                    : () => router.push({ pathname: "/people/[id]", params: { id: person.id, company } })
                }
              />
            ) : (
              <SectionTitle title={title ?? ""} />
            )
          }
          ListEmptyComponent={
            <ScreenState
              icon={icons.links}
              title="No reporting lines yet"
              detail="They come from the manager of each person."
            />
          }
        />
      )}
      {work && open && (department || (open === "new" && leader)) ? (
        <DepartmentSheet key={open} department={department} list={list} onClose={() => setOpen(null)} />
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  head: { padding: space.lg, gap: space.md },
  dot: {
    width: size.icon,
    height: size.icon,
    borderRadius: radius.pill,
    borderWidth: border.line,
    borderColor: color.control,
  },
});
