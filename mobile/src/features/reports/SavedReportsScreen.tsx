// No drawing: follows Tasks
// M6-T08.2 (G-KPI-C21): the saved reports of this person, each with its time, On or Paused, and the next sending. For
// leaders also the reports of people who left.
import { router } from "expo-router";
import { FlatList, StyleSheet } from "react-native";
import type { SavedDefinition } from "../../../../shared/reports/types";
import { useExecutionRead } from "../../execution";
import { FeedbackContext } from "../../feedback";
import { FloatingButton, FLOATING_SPACE } from "../../ui/FloatingButton";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { ScreenState } from "../../ui/ScreenState";
import { notAvailableText } from "../shell/accessRule";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { LeftPeopleReports } from "./LeftPeopleReports";
import { sendWords, timeWords } from "./savedWords";
import { useOffline } from "./useOffline";
import type { SavedReportAnswer } from "./useSavedReport";

const PAGE = "/report/saved";

export function SavedReportsScreen() {
  const { company, work } = useWorkspace();
  const offline = useOffline();
  const list = useExecutionRead<{ definitions: SavedDefinition[] | null }>("/reports/definitions");
  const reports = list.data?.definitions ?? [];
  const viewer = work?.me.role === "viewer";
  const openNew = () => router.push({ pathname: PAGE, params: { company, form: "new" } });

  return (
    <PageFrame
      page={PAGE}
      title="Saved reports"
      offlineTitle="Saved reports need internet"
      scroll={false}
      floating={
        work && !viewer ? (
          <FloatingButton main={{ label: "New saved report", icon: icons.add, onPress: openNew, testID: "saved-report-new" }} />
        ) : undefined
      }
    >
      <FlatList
        testID="saved-reports"
        data={reports}
        keyExtractor={({ id }) => id}
        initialNumToRender={12}
        contentContainerStyle={styles.list}
        renderItem={({ item, index }) => (
          <SavedRow
            report={item}
            first={index === 0}
            onOpen={() => router.push({ pathname: PAGE, params: { company, id: item.id } })}
          />
        )}
        ListEmptyComponent={
          list.loading ? (
            <Loading label="Loading the saved reports" />
          ) : list.denied ? (
            <ScreenState icon={icons.lock} title={notAvailableText.replace(/\.$/, "")} detail="Ask a leader of your company for it." />
          ) : list.error ? (
            <ScreenState
              icon={offline ? icons.offline : icons.failed}
              title="The saved reports did not load"
              detail={offline ? "Check your connection." : "Try again in a moment."}
              action={{ label: "Try again", icon: icons.retry, onPress: list.retry }}
            />
          ) : (
            <ScreenState
              icon={icons.repeat}
              title="No saved reports yet"
              detail={viewer ? "You cannot make one." : "Save a report once. Then make it again, or let it be sent."}
            />
          )
        }
        ListFooterComponent={
          <FeedbackContext.Provider value={null}>
            <LeftPeopleReports />
          </FeedbackContext.Provider>
        }
      />
    </PageFrame>
  );
}

/** The list of the server does not say when a report is sent, so each row on the screen asks for its own. */
function SavedRow({ report, first, onOpen }: { report: SavedDefinition; first: boolean; onOpen: () => void }) {
  const { work } = useWorkspace();
  const on = report.state === "active";
  const one = useExecutionRead<SavedReportAnswer>(`/reports/definitions/${encodeURIComponent(report.id)}`, on);
  const next = on ? sendWords(one.data?.schedule, work?.company.timezone || "UTC") : "";
  const { configuration } = report;
  const second = [on ? "On" : "Paused", timeWords(configuration), next].filter(Boolean).join(". ");
  return (
    <ListRow
      first={first}
      title={configuration.name}
      lead={<IconBox icon={on ? icons.repeat : icons.pause} of={on ? "green" : "grey"} />}
      second={second}
      spokenLabel={`${configuration.name}. ${second}`}
      testID="saved-report-row"
      onPress={onOpen}
    />
  );
}

const styles = StyleSheet.create({
  list: { paddingBottom: FLOATING_SPACE }, // the last row stays free of the button
});
