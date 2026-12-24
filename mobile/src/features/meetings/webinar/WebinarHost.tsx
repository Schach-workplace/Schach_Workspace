// No drawing: follows ChatDetails. What the hosts of a webinar do: who signed up, stop questions, close, cancel.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { border, color, space, text } from "../../../ui/theme";
import type { WebinarView } from "./useWebinar";

const QUESTIONS = {
  closed: { title: "Close this webinar?", confirmLabel: "Close webinar", confirmIcon: icons.lock, done: "Webinar closed" },
  cancelled: { title: "Cancel this webinar?", confirmLabel: "Cancel webinar", confirmIcon: icons.close, done: "Webinar cancelled" },
} as const;

export type WebinarHostProps = {
  state: WebinarView;
  visible: boolean; // false while the app checks the access
  nameOf: (id: string) => string;
};

export function WebinarHost({ state, visible, nameOf }: WebinarHostProps) {
  const say = useMessage();
  const [ends, setEnds] = useState<keyof typeof QUESTIONS | null>(null);
  const { webinar, open, people, working } = state;
  if (!state.canManage || !webinar) return null;
  const { done, ...question } = QUESTIONS[ends ?? "closed"];

  async function turnQuestions() {
    const stops = webinar?.questionsOpen;
    if (await state.turnQuestions()) say({ kind: "done", title: stops ? "No new questions" : "Questions are open" });
  }
  async function end() {
    if (!ends || !(await state.end(ends))) return;
    setEnds(null);
    say({ kind: "done", title: done });
  }
  return (
    <>
      <SectionTitle title="For the hosts" />
      <View style={styles.rows}>
        <MenuRow
          icon={icons.people}
          label={working === "people" ? "Loading the people…" : "Who signed up"}
          detail={`${state.state?.registrations ?? 0} of ${state.state?.audienceCap ?? 0} places`}
          testID="webinar-people"
          onPress={() => void state.loadPeople()}
        />
        {open ? (
          <>
            <MenuRow
              icon={icons.question}
              label={webinar.questionsOpen ? "Stop questions" : "Allow questions"}
              testID="webinar-questions"
              onPress={() => void turnQuestions()}
            />
            <MenuRow
              icon={icons.lock}
              label="Close"
              spokenLabel="Close the webinar"
              detail="It is over. Nobody can sign up or ask any more"
              testID="webinar-close"
              onPress={() => {
                state.clearProblem();
                setEnds("closed");
              }}
            />
            <MenuRow
              icon={icons.close}
              label="Cancel"
              spokenLabel="Cancel the webinar"
              detail="It does not take place"
              danger
              testID="webinar-cancel"
              onPress={() => {
                state.clearProblem();
                setEnds("cancelled");
              }}
            />
          </>
        ) : null}
      </View>
      <ConfirmSheet
        {...question}
        open={!!ends && open && visible}
        detail={`Nobody can sign up for "${webinar.title}" or ask questions any more.`}
        danger
        final
        busy={working === "closed" || working === "cancelled"}
        busyLabel="One moment…"
        error={state.problem || undefined}
        onConfirm={() => void end()}
        onClose={() => setEnds(null)}
      />
      {/* The notes are read again each time and go away with the sheet */}
      <Sheet open={!!people && visible} title="Who signed up" onClose={state.closePeople}>
        {people?.map((one, i) => (
          <ListRow key={one.userId} first={i === 0} title={nameOf(one.userId)} second={one.note || undefined} />
        ))}
        {people && !people.length ? <Text style={styles.empty}>Nobody has signed up yet.</Text> : null}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  rows: { borderTopWidth: border.line, borderTopColor: color.line },
  empty: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.xl },
});
