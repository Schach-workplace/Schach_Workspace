// M11-T09.2: the page People: everybody this person may see, with a search and filters inside the list.
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View, type ListRenderItemInfo } from "react-native";
import { client } from "../../client";
import { Avatar } from "../../ui/Avatar";
import { FilterChip } from "../../ui/FilterChip";
import { FloatingButton, useFloatingSpace } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SearchField } from "../../ui/SearchField";
import { StatusWord } from "../../ui/StatusWord";
import { avatar, color, space } from "../../ui/theme";
import { notSentMessage } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { PeopleFiltersSheet, statusChoices } from "./PeopleFiltersSheet";
import { PeopleMenuSheet, type PeopleMenu } from "./PeopleMenuSheet";
import { usePeopleList, type PeopleRow } from "./usePeopleList";

const keyOf = (row: PeopleRow) => row.key;

export function PeopleListScreen() {
  const underButton = { paddingBottom: useFloatingSpace() };
  const w = useWorkspace();
  const { company } = w;
  const list = usePeopleList();
  const { work, leader, filters, invitations } = list;
  const say = useMessage();
  const [searching, setSearching] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [menu, setMenu] = useState<PeopleMenu | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function refresh() {
    const generation = client.generation;
    setRefreshing(true);
    if (invitations.state === "failed") invitations.retry();
    try {
      await w.refresh();
    } catch (error) {
      if (alive.current && generation === client.generation)
        say(notSentMessage(error, { title: "People not updated", tryAgain: () => void refresh() }));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }

  const clear = () => {
    list.clear();
    setSearching(false);
  };

  const renderItem = ({ item, index }: ListRenderItemInfo<PeopleRow>) => (
    <ListRow
      title={item.name}
      second={item.second}
      lead={<Avatar person={item.person} size={avatar.people} decorative />}
      trail={item.status ? <StatusWord of={item.status} withIcon /> : undefined}
      spokenLabel={[item.name, item.second, item.status && item.statusWord].filter(Boolean).join(", ")}
      first={index === 0}
      testID="people-row"
      onPress={() =>
        item.invited
          ? router.push({ pathname: "/people/invite", params: { id: item.id, company } })
          : router.push({ pathname: "/people/[id]", params: { id: item.id, company } })
      }
    />
  );

  const status = filters.status && statusChoices(leader).find(({ value }) => value === filters.status)?.label;
  const department =
    filters.departmentId && (work?.departments.find(({ id }) => id === filters.departmentId)?.name ?? "Department");

  return (
    <PageFrame
      page="/people"
      title="People"
      subtitle={list.count || undefined}
      offlineTitle="People need internet"
      scroll={false}
      actions={
        work
          ? [
              {
                icon: icons.search,
                label: searching ? "Close the search" : "Search people",
                testID: "people-search",
                onPress: () => {
                  if (searching) list.setSearch("");
                  setSearching(!searching);
                },
              },
              {
                icon: icons.filters,
                label: list.filterCount ? `Filters, ${list.filterCount} set` : "Filters",
                testID: "people-filters",
                onPress: () => setFiltering(true),
              },
              {
                icon: icons.moreActions,
                label: "More for people",
                testID: "people-more",
                onPress: () => setMenu("more"),
              },
            ]
          : undefined
      }
      floating={
        leader ? (
          <FloatingButton
            main={{
              label: "Add",
              spokenLabel: "Add people",
              icon: icons.add,
              testID: "people-add",
              onPress: () => setMenu("add"),
            }}
          />
        ) : undefined
      }
    >
      {work ? (
        <>
          {searching || list.filterCount || invitations.state === "failed" ? (
            <View style={styles.head}>
              {searching ? (
                <SearchField
                  label="Search people"
                  placeholder="Name, email or employee ID"
                  value={list.search}
                  onChange={list.setSearch}
                  autoFocus
                />
              ) : null}
              {list.filterCount ? (
                <View style={styles.chips}>
                  {status ? (
                    <FilterChip
                      label={status}
                      on
                      spokenLabel={`Status: ${status}`}
                      onPress={() => list.setFilters({ ...filters, status: "" })}
                    />
                  ) : null}
                  {department ? (
                    <FilterChip
                      label={department}
                      on
                      spokenLabel={`Department: ${department}`}
                      onPress={() => list.setFilters({ ...filters, departmentId: "" })}
                    />
                  ) : null}
                </View>
              ) : null}
              {invitations.state === "failed" ? (
                <Notice
                  kind="red"
                  text="The invited people could not be loaded."
                  action={{ label: "Try again", onPress: invitations.retry }}
                />
              ) : null}
            </View>
          ) : null}
          <FlatList
            testID="people-list"
            style={styles.fill}
            data={list.rows}
            keyExtractor={keyOf}
            renderItem={renderItem}
            initialNumToRender={12}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={[styles.list, leader && underButton]}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void refresh()}
                tintColor={color.sub}
                colors={[color.ink]}
              />
            }
            ListEmptyComponent={
              invitations.state === "loading" ? (
                <Loading label="Loading the invited people" />
              ) : list.narrowed ? (
                <ScreenState
                  icon={icons.search}
                  title="No person found"
                  detail="Try another name, or clear the search and the filters."
                  action={{ label: "Clear", icon: icons.close, onPress: clear }}
                />
              ) : (
                <ScreenState
                  icon={icons.people}
                  title="No people yet"
                  detail="The people of your company stand here."
                />
              )
            }
          />
          <PeopleFiltersSheet
            open={filtering}
            onClose={() => setFiltering(false)}
            filters={filters}
            onChange={list.setFilters}
            departments={work.departments}
            leader={leader}
          />
          <PeopleMenuSheet
            menu={menu}
            onClose={() => setMenu(null)}
            company={company}
            bulkImport={!!work.peopleBulkImportEnabled}
            list={list}
          />
        </>
      ) : w.error ? (
        <ScreenState
          icon={icons.failed}
          title="We could not load the people"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void refresh() }}
        />
      ) : (
        <Loading label="Loading the people" />
      )}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  head: { paddingVertical: space.md, paddingHorizontal: space.lg, gap: space.near },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
