// No drawing: follows NewTask
// M11-T25.4: "Ask a team", the form for work from another team. It lies over the list of Team requests.
import { router, usePreventRemove } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View, type TextInputInstance } from "react-native";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { ScreenState } from "../../ui/ScreenState";
import { SelectField } from "../../ui/SelectField";
import { TextButton } from "../../ui/TextButton";
import { space } from "../../ui/theme";
import { companyDate } from "../../workDates";
import { HOME_ZONE } from "../home/homeParts";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { tellRequestSent } from "./requestsSent";
import { requestProblems, useRequestForm, type RequestProblem } from "./useRequestForm";
import { useRequestTeams, type RequestTeam } from "./useWorkRequests";

// Another company, person or right is a new form
export function RequestFormScreen() {
  const w = useWorkspace();
  return <RequestFormPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} />;
}

function RequestFormPage() {
  const { company, work } = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const form = useRequestForm(() => !phoneOffline(strip));
  const { draft, set, busy } = form;
  const list = useRequestTeams();
  // The list is read again after a trip to the background. The form stays then
  const [known, setKnown] = useState<RequestTeam[] | null>(null);
  const idsOf = (some: RequestTeam[]) => some.map(({ id }) => id).join();
  if (list.ready && (!known || idsOf(known) !== idsOf(list.teams))) setKnown(list.teams);
  const teams = list.denied ? null : known;
  const [sheet, setSheet] = useState<"team" | "project" | null>(null);
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const title = useRef<TextInputInstance>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The arrow, the Android back key and the swipe of the iPhone. A form on its way keeps its values, so nothing asks
  const freePage = usePreventRemove(form.changed && !busy, ({ repeat }) => {
    if (form.isKept()) setLeaving({ repeat });
    else repeat();
  });

  const zone = work?.company.timezone || HOME_ZONE;
  const team = teams?.find(({ id }) => id === draft.departmentId)?.name;
  const projects = work?.projects ?? [];
  // A team that is gone from the list cannot be asked
  const problems = requestProblems({ ...draft, departmentId: team ? draft.departmentId : "" });
  const errorOf = (field: RequestProblem["field"]) =>
    tried ? problems.find((one) => one.field === field)?.text : undefined;

  function back() {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/team-requests", params: { company, view: "from" } });
  }

  async function submit() {
    if (!team || problems.length) {
      setTried(true);
      if (problems[0]?.field === "title") title.current?.focus();
      say({
        kind: "missing",
        title: problems.length > 1 ? `${problems.length} things are missing` : problems[0]?.note ?? "The team is missing",
        detail: problems[0]?.text,
      });
      return;
    }
    // The card can be pressed after its form was sent or thrown away
    const answer = await form.send(() => {
      if (form.isKept()) void submit();
    });
    if (answer.kind === "nothing") return;
    if (answer.kind === "failed") {
      say(answer.message);
      return;
    }
    tellRequestSent();
    say({ kind: "done", title: "Request sent", detail: `${team} can see it now.` });
    if (!alive.current) return;
    freePage();
    back();
  }

  const frame = {
    page: "/team-requests/new",
    title: "Ask a team",
    subtitle: "Work from another team",
    offlineTitle: "A new request needs internet",
    onBack: back,
  };
  if (work?.me.role === "viewer")
    return (
      <PageFrame {...frame}>
        <ScreenState
          icon={icons.lock}
          title="You cannot ask for work"
          detail="Your role only reads. Ask an admin when you need more."
        />
      </PageFrame>
    );
  if (!work || !teams?.length)
    return (
      <PageFrame {...frame}>
        {list.denied ? (
          <ScreenState
            icon={icons.lock}
            title="You cannot open Team requests"
            detail="Your access may have changed. Ask the person who manages the company."
          />
        ) : list.error && !teams ? (
          <ScreenState
            icon={icons.failed}
            title="We could not load the teams"
            detail="Check your internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: list.retry }}
          />
        ) : work && teams ? (
          <ScreenState
            icon={icons.people}
            title="There is no other team yet"
            detail="An admin can add departments. Then you can ask them for work."
          />
        ) : (
          <Loading label="Loading the teams" />
        )}
      </PageFrame>
    );

  return (
    <PageFrame
      {...frame}
      strip={
        <ActionStrip
          aboveTabs
          note={problems.length > 1 ? `${problems.length} things are missing` : problems[0]?.note}
          noteIcon={icons.record}
        >
          <Button
            label="Send request"
            kind="primary"
            icon={icons.send}
            busy={busy}
            busyLabel="Sending…"
            testID="request-send"
            onPress={() => void submit()}
          />
        </ActionStrip>
      }
    >
      <View testID="request-form" pointerEvents={busy ? "none" : "auto"} style={styles.form}>
        <SelectField
          label="Which team"
          required
          icon={icons.people}
          value={team}
          placeholder="Choose a team"
          error={errorOf("departmentId")}
          onPress={() => setSheet("team")}
        />
        <Field
          ref={title}
          label="What do you need?"
          required
          maxLength={160}
          value={draft.title}
          onChangeText={(words) => set({ title: words })}
          error={errorOf("title")}
          testID="request-title"
        />
        <Field
          label="Details"
          multiline
          maxLength={4000}
          help="Sizes, amounts, the place: what the team has to know."
          value={draft.details}
          onChangeText={(details) => set({ details })}
          testID="request-details"
        />
        <View>
          <DateChoice
            label="Needed by"
            sheetTitle="Pick the day when you need it"
            help="Leave it empty when any day is fine."
            value={draft.neededBy}
            min={companyDate(new Date(), zone)}
            timeZone={zone}
            onChange={(neededBy) => set({ neededBy })}
          />
          {draft.neededBy ? (
            <View style={styles.clear}>
              <TextButton label="No date" onPress={() => set({ neededBy: "" })} />
            </View>
          ) : null}
        </View>
        {projects.length || draft.projectId ? (
          <SelectField
            label="Project"
            icon={icons.projects}
            value={
              projects.find(({ id }) => id === draft.projectId)?.name ??
              (draft.projectId ? "Not in the list any more" : undefined)
            }
            placeholder="No project"
            onPress={() => setSheet("project")}
          />
        ) : null}
      </View>

      <TaskChoiceSheet
        open={sheet === "team"}
        title="Which team"
        search="Find a team"
        choices={teams.map(({ id, name }) => ({ id, label: name }))}
        value={draft.departmentId ? [draft.departmentId] : []}
        onChange={([departmentId = ""]) => set({ departmentId })}
        onClose={() => setSheet(null)}
      />
      <TaskChoiceSheet
        open={sheet === "project"}
        title="Project"
        intro="The other team sees its name when it can open the project."
        none="No project"
        search="Find a project"
        choices={projects.map(({ id, name }) => ({ id, label: name }))}
        value={draft.projectId ? [draft.projectId] : []}
        onChange={([projectId = ""]) => set({ projectId })}
        onClose={() => setSheet(null)}
      />
      <ConfirmSheet
        open={!!leaving}
        title="Leave this form?"
        detail="Your request is not sent yet. What you typed will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          form.forget();
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, gap: space.fields },
  clear: { alignItems: "flex-start" },
});
