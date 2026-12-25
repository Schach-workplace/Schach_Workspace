// M11-T28.3: the list of guides. New guide and Ask the guides open in its place (M11-T29).
import { router, useIsFocused } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import type { KnowledgePilot } from "../../../../shared/knowledge/types";
import { FilterChip } from "../../ui/FilterChip";
import { FloatingButton, useFloatingSpace } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { ScreenState } from "../../ui/ScreenState";
import { SearchField } from "../../ui/SearchField";
import { Sheet } from "../../ui/Sheet";
import { color, space } from "../../ui/theme";
import { companyDate } from "../../workDates";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { GuideAnswerScreen } from "./GuideAnswerScreen";
import { GuideFormScreen } from "./GuideFormScreen";
import { GuideRow } from "./GuideRow";
import { isMyGuide, matchingGuides, useGuides } from "./useGuides";

const AREAS: readonly { value: KnowledgePilot; label: string }[] = [
  { value: "all", label: "All" },
  { value: "engineering", label: "Engineering" },
  { value: "office", label: "Office" },
  { value: "field", label: "Site" },
];

export function KnowledgeListScreen() {
  const underButton = { paddingBottom: useFloatingSpace() };
  const w = useWorkspace();
  const { company } = w;
  const say = useMessage();
  const me = w.session?.user.id ?? "";
  const [mine, setMine] = useState(false);
  const list = useGuides({
    mine,
    active: useIsFocused(),
    onMissed: (tryAgain) =>
      say({
        kind: "failed",
        title: "Guides not updated",
        detail: "Check your internet, then try again.",
        action: { label: "Try again", onPress: tryAgain },
      }),
  });
  const guides = list.shown?.articles;
  const [searching, setSearching] = useState(false);
  const [words, setWords] = useState("");
  const [area, setArea] = useState<KnowledgePilot>("all");
  const [open, setOpen] = useState<"new" | "tools" | "ask" | null>(null);
  const [now] = useState(() => new Date());
  const mineOnly = useMemo(() => (mine ? guides?.filter((guide) => isMyGuide(guide, me)) : guides), [guides, mine, me]);
  const found = useMemo(() => matchingGuides(mineOnly ?? [], area, words), [mineOnly, area, words]);

  const live = w.foreground ? w.work : null;
  const canWrite = !!live && live.me.role !== "viewer";
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const today = companyDate(now, zone);
  const close = () => setOpen(null);
  const newGuide = () => setOpen("new");
  const openGuide = (id: string) => router.push({ pathname: "/knowledge/[id]", params: { id, company } });
  const showAll = () => {
    setWords("");
    setArea("all");
    setMine(false);
  };

  function toggleSearch() {
    setWords("");
    setSearching(!searching);
  }

  function empty() {
    if (list.status === "loading") return <Loading label="Loading the guides" />;
    if (list.status === "failed")
      return (
        <ScreenState
          icon={icons.failed}
          title="We could not load the guides"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: list.refresh }}
        />
      );
    if (list.status === "denied")
      return (
        <ScreenState
          icon={icons.lock}
          title="You cannot open the guides"
          detail="Your access may have changed. Try again, or ask the person who manages the company."
          action={{ label: "Try again", icon: icons.retry, onPress: list.refresh }}
        />
      );
    if (mineOnly?.length)
      return (
        <ScreenState
          icon={icons.search}
          title="No guide matches"
          detail="Try another word or another area."
          action={{ label: "Show all guides", onPress: showAll }}
        />
      );
    if (mine)
      return (
        <ScreenState
          icon={icons.knowledge}
          title="You have no guides"
          detail="The guides that you write or check stand here, also drafts and archived ones."
          action={{ label: "Show all guides", onPress: showAll }}
        />
      );
    return (
      <ScreenState
        icon={icons.knowledge}
        title="No guides yet"
        detail={canWrite ? "Write down how a job is done, so that others can read it." : "Guides that you may read stand here."}
        action={canWrite ? { label: "New guide", icon: icons.add, onPress: newGuide } : undefined}
      />
    );
  }

  if (open === "new")
    return (
      <GuideFormScreen
        onClose={close}
        onCommitted={({ id }) => {
          say({ kind: "done", title: "Guide saved", detail: "It is a draft. The reviewer must check it now." });
          close();
          openGuide(id);
        }}
        onSaved={list.refresh}
      />
    );
  // It stays under the guide that a source opens, so that Back leads to the answer
  if (open === "ask") return <GuideAnswerScreen onClose={close} onOpen={openGuide} />;

  return (
    <PageFrame
      page="/knowledge"
      title="Knowledge"
      subtitle="Guides for site and office"
      scroll={false}
      actions={
        live
          ? [
              {
                icon: searching ? icons.close : icons.search,
                label: searching ? "Close search" : "Search guides",
                onPress: toggleSearch,
                testID: "guides-search",
              },
              {
                icon: icons.moreActions,
                label: "More for guides",
                onPress: () => setOpen("tools"),
                testID: "guides-more",
              },
            ]
          : undefined
      }
      floating={
        canWrite ? (
          <FloatingButton main={{ label: "New guide", icon: icons.add, onPress: newGuide, testID: "guides-new" }} />
        ) : undefined
      }
    >
      <FlatList
        testID="guides-list"
        data={found}
        keyExtractor={({ id }) => id}
        renderItem={({ item, index }) => (
          <GuideRow guide={item} zone={zone} today={today} first={!index} onOpen={openGuide} />
        )}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.list, canWrite && underButton]}
        refreshControl={
          <RefreshControl
            refreshing={list.refreshing}
            onRefresh={list.refresh}
            tintColor={color.sub}
            colors={[color.ink]}
          />
        }
        ListHeaderComponent={
          searching || guides?.length || canWrite ? (
            <View style={styles.head}>
              {searching ? (
                <SearchField label="Search guides" value={words} onChange={setWords} autoFocus />
              ) : null}
              {guides?.length ? (
                <View accessibilityRole="radiogroup" accessibilityLabel="Area" style={styles.chips}>
                  {AREAS.map(({ value, label }) => (
                    <FilterChip
                      key={value}
                      label={label}
                      choice="one"
                      on={area === value}
                      onPress={() => setArea(value)}
                      testID={`guides-area-${value}`}
                    />
                  ))}
                </View>
              ) : null}
              {/* Also without a list: a draft or an archived guide is only found here */}
              {canWrite ? (
                <FilterChip label="My guides" on={mine} onPress={() => setMine(!mine)} testID="guides-mine" />
              ) : null}
            </View>
          ) : undefined
        }
        ListEmptyComponent={empty()}
      />

      <Sheet open={open === "tools"} title="More for guides" onClose={close}>
        <MenuRow
          icon={icons.question}
          label="Ask the guides"
          detail="Choose guides and ask a question. The answer shows its sources"
          testID="guides-ask"
          onPress={() => setOpen("ask")}
        />
      </Sheet>
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  head: { paddingVertical: space.wide, paddingHorizontal: space.lg, gap: space.near },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
