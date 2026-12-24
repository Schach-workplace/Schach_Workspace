// The page of before. Nothing opens it any more: features/development has all its pages (M11-T30). It goes away with its
// test, which still proves the hooks of features/development.
import { useState } from "react";
import { FlatList } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Page, useWorkspace } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import {
  ScreenHeading,
  Surface,
  RecordCard,
  EmptyState,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import PersonPicker from "./PersonPicker";
import type { DevelopmentPilot, DevelopmentPlan } from "../../shared/growth/types";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
import { formatWorkDate } from "./workDates";
import {
  useDevelopmentPlan,
  useDevelopmentPlans,
  useMentorFeedback,
  usePlanForm,
  type DevelopmentForm,
} from "./features/development/useDevelopment";
import { notAvailableText } from "./features/shell/accessRule";

type GrowthScreenProps = {
  /** Open this form at once. The page goes away with it. */
  form?: DevelopmentForm;
  onCommitted?: (plan: string) => void;
  onClose?: () => void;
};

export default function GrowthScreen(props: GrowthScreenProps) {
  const w = useWorkspace();
  return (
    <GrowthHome
      key={[
        w.company,
        w.session?.user.id,
        w.policyEpoch,
        w.work?.readBasis,
      ].join(":")}
      {...props}
    />
  );
}
function GrowthHome({ form, onCommitted, onClose }: GrowthScreenProps) {
  const w = useWorkspace(),
    { catalog, list, pilots, formPilots: editorPilots } = useDevelopmentPlans();
  const [selected, setSelected] = useState(form && form.kind !== "new" ? form.plan : ""),
    [creating, setCreating] = useState(form?.kind === "new");
  if (catalog.denied && creating) setCreating(false);
  return (
    <Page scroll={false} safeBottom>
      {!!selected && (
        <Sheet
          title="Development plan"
          scroll={false}
          swipeToDismiss
          onClose={() => {
            setSelected("");
            list.retry();
            onClose?.();
          }}
        >
          <GrowthDetail
            id={selected}
            pilots={pilots}
            start={form?.kind}
            onCommitted={onCommitted}
            onDone={onClose}
          />
        </Sheet>
      )}
      <Box style={{ flex: 1 }}>
        <FlatList
          showsVerticalScrollIndicator={false}
          data={list.ready ? (list.data?.plans ?? []) : []}
          keyExtractor={(p) => p.id}
          contentContainerStyle={mobileUI.listContent}
          ListHeaderComponent={
            <Box style={copyStyle.stack}>
              <ScreenHeading
                title="Development"
                description="Your learning, evidence and mentor conversations."
                action={
                  w.work?.me.role !== "viewer" && catalog.ready ? (
                    <Action
                      title="New development plan"
                      primary
                      onPress={() => setCreating(true)}
                    />
                  ) : undefined
                }
              />
              <StatusNotice>
                Only you and your current mentor can read your plan. Career
                roles describe your development.
              </StatusNotice>
              {catalog.denied && !list.error && (
                <StatusNotice tone="error">{notAvailableText}</StatusNotice>
              )}
              {!!list.error ? (
                <StatusNotice
                  tone="error"
                  action={
                    <Action
                      title="Retry development plans"
                      onPress={() => list.retry()}
                    />
                  }
                >
                  {list.denied ? notAvailableText : list.error}
                </StatusNotice>
              ) : (
                <Action
                  title="Refresh development plans"
                  quiet
                  onPress={() => list.retry()}
                />
              )}
            </Box>
          }
          ListEmptyComponent={
            list.error ? undefined : list.ready ? (
              <EmptyState
                title="No development plans yet"
                description="Plans you own or mentor appear here."
              />
            ) : (
              <StatusNotice>Checking development access…</StatusNotice>
            )
          }
          renderItem={({ item: p }) => (
            <RecordCard
              title={p.title}
              label={"Open development plan: " + p.title}
              status={p.state === "archived" ? "Archived" : "Active"}
              statusTone={p.state === "archived" ? "neutral" : "success"}
              detail={p.careerRole + " · " + p.careerLevel}
              onPress={() => setSelected(p.id)}
            />
          )}
        />
      </Box>
      {creating && !!editorPilots.length && (
        <PlanEditor
          pilots={editorPilots}
          checking={!catalog.ready}
          onCommitted={onCommitted}
          onClose={() => {
            setCreating(false);
            onClose?.();
          }}
          onSaved={(id) => {
            setCreating(false);
            if (onClose) return onClose();
            setSelected(id);
            list.retry();
          }}
        />
      )}
    </Page>
  );
}
function GrowthDetail({
  id,
  pilots,
  start,
  onCommitted,
  onDone,
}: {
  id: string;
  pilots: DevelopmentPilot[];
  start?: DevelopmentForm["kind"];
  onCommitted?: (plan: string) => void;
  onDone?: () => void;
}) {
  const w = useWorkspace();
  const q = useDevelopmentPlan(id);
  const [edit, setEdit] = useState(start === "edit"),
    [review, setReview] = useState(start === "feedback");
  if (q.denied && (edit || review)) {
    setEdit(false);
    setReview(false);
  }
  return (
    <Box style={{ flex: 1 }}>
      {!q.ready || !q.data ? (
        <Box style={copyStyle.stack}>
          <Text style={copyStyle.text}>
            {q.denied
              ? notAvailableText
              : q.error || "Checking current plan access…"}
          </Text>
          <Action title="Retry current plan" onPress={() => q.retry()} />
        </Box>
      ) : (
        <FlatList
          showsVerticalScrollIndicator={false}
          data={q.data.reviews}
          keyExtractor={(r) => r.id}
          ListHeaderComponent={
            <Box style={copyStyle.stack}>
              <ScreenHeading
                title={q.data.plan.title}
                description={
                  q.data.plan.careerRole + " · " + q.data.plan.careerLevel
                }
              />
              <Surface>
                <Text style={mobileUI.sectionTitle}>Development objective</Text>
                <Text style={ui.body}>{q.data.plan.objective}</Text>
                <Text style={ui.subtitle}>
                  Competencies: {q.data.plan.competencyIds.join(", ")}
                </Text>
                <Text style={ui.subtitle}>
                  Audience: plan owner
                  {q.data.plan.mentorId ? " and current mentor" : " only"}
                </Text>
              </Surface>
              <Surface>
                <Text style={mobileUI.sectionTitle}>Learning actions</Text>
                {q.data.plan.learningActions.map((s, i) => (
                  <Text key={i} style={ui.body}>
                    {i + 1}. {s}
                  </Text>
                ))}
                <Text style={mobileUI.sectionTitle}>
                  Employee evidence note
                </Text>
                <Text style={ui.body}>
                  {q.data.plan.evidenceNote || "No evidence note published."}
                </Text>
              </Surface>
              {q.data.canEdit && !!pilots.length && (
                <Action
                  title="Edit development plan"
                  onPress={() => setEdit(true)}
                />
              )}
              {q.data.canReview && (
                <Action
                  title="Add mentor feedback"
                  onPress={() => setReview(true)}
                />
              )}
              <Text style={mobileUI.sectionTitle}>Mentor feedback</Text>
            </Box>
          }
          ListEmptyComponent={
            <Text style={ui.subtitle}>No mentor feedback yet.</Text>
          }
          renderItem={({ item: r }) => (
            <Surface>
              <Text style={ui.body}>{r.feedback}</Text>
              <Text style={ui.subtitle}>Next step: {r.nextStep}</Text>
              <Text style={ui.metadata}>
                Recorded at plan version {r.planVersion} · {formatWorkDate(r.createdAt, w.work?.company?.timezone)}
              </Text>
            </Surface>
          )}
        />
      )}
      {edit && q.ready && q.data?.canEdit && !!pilots.length && (
        <PlanEditor
          key={id}
          plan={q.data.plan}
          pilots={pilots}
          onCommitted={onCommitted}
          onClose={() => {
            setEdit(false);
            onDone?.();
          }}
          onSaved={() => {
            setEdit(false);
            q.retry();
            onDone?.();
          }}
        />
      )}
      {review && q.ready && q.data?.canReview && (
        <MentorReview
          plan={q.data.plan}
          onCommitted={onCommitted}
          onClose={() => {
            setReview(false);
            onDone?.();
          }}
          onSaved={() => {
            setReview(false);
            q.retry();
            onDone?.();
          }}
        />
      )}
    </Box>
  );
}
function Field({
  label,
  value,
  onChange,
  disabled,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  disabled: boolean;
  multiline?: boolean;
}) {
  return (
    <Box style={copyStyle.stack}>
      <Text style={ui.name}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.secondary}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        multiline={multiline}
        style={ui.input}
      />
    </Box>
  );
}
function PlanEditor({
  plan: latestPlan,
  pilots,
  checking = false,
  onCommitted,
  onClose,
  onSaved,
}: {
  plan?: DevelopmentPlan;
  pilots: DevelopmentPilot[];
  checking?: boolean;
  onCommitted?: (id: string) => void;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const w = useWorkspace();
  const form = usePlanForm({ plan: latestPlan, pilots, checking, onCommitted, onSaved });
  const { plan, pilot, shown, locked, set, confirmed } = form;
  const mentor =
    w.work?.people.find((p) => p.id === shown.mentorId)?.name ??
    (shown.mentorId ? "Previously selected mentor" : "Only you");
  return (
    <Sheet
      title={plan ? "Edit development plan" : "New development plan"}
      onClose={onClose}
      busy={form.busy}
    >
      {!plan && (
        <Box style={ui.row}>
          {pilots.map((p) => (
            <Action
              key={p.id}
              title={p.label}
              selected={p.id === shown.pilot}
              disabled={locked}
              onPress={() => form.choosePilot(p)}
            />
          ))}
        </Box>
      )}
      <Field
        label="Plan title"
        value={shown.title}
        disabled={locked}
        onChange={(s) => set("title", s)}
      />
      <Field
        label="Career role (does not grant permissions)"
        value={shown.careerRole}
        disabled={locked}
        onChange={(s) => set("careerRole", s)}
      />
      <Text style={ui.name}>Career level</Text>
      <Box style={ui.row}>
        {pilot.levels.map((level) => (
          <Action
            key={level}
            title={level}
            selected={shown.careerLevel === level}
            disabled={locked}
            onPress={() => set("careerLevel", level)}
          />
        ))}
      </Box>
      <Text style={ui.name}>Development competencies</Text>
      {pilot.competencies.map((c) => (
        <Action
          key={c.id}
          title={c.label}
          selected={shown.competencyIds.includes(c.id)}
          disabled={locked}
          onPress={() => form.toggleSkill(c.id)}
        />
      ))}
      <Field
        label="Development objective"
        value={shown.objective}
        disabled={locked}
        multiline
        onChange={(s) => set("objective", s)}
      />
      <Text style={ui.subtitle}>
        Suggested learning: {pilot.suggestedLearning.join(" · ")}
      </Text>
      <Field
        label="Learning actions (one per line)"
        value={form.learning}
        disabled={locked}
        multiline
        onChange={form.setLearning}
      />
      <Field
        label="Evidence note shared with your mentor"
        value={shown.evidenceNote}
        disabled={locked}
        multiline
        onChange={(s) => set("evidenceNote", s)}
      />
      <PersonPicker
        people={(w.work?.people ?? []).filter(
          (p) => p.active && p.role !== "viewer",
        )}
        excludeIds={[w.session?.user.id ?? ""]}
        value={shown.mentorId}
        label="Development mentor"
        disabled={locked}
        onChange={(s) => set("mentorId", s)}
      />
      {!!shown.mentorId && (
        <Action
          title="Remove mentor from plan audience"
          disabled={locked}
          onPress={() => set("mentorId", "")}
        />
      )}
      {plan && (
        <Action
          title={
            shown.state === "archived" ? "Restore active plan" : "Archive plan"
          }
          disabled={locked}
          onPress={() =>
            set("state", shown.state === "archived" ? "active" : "archived")
          }
        />
      )}
      <Surface>
        <Text style={ui.name}>Plan audience: {mentor}</Text>
        <Text style={ui.body}>
          Saving publishes the objective, learning actions and evidence note to
          this audience. Include only information you intend to share. No
          private conversations are copied automatically.
        </Text>
      </Surface>
      {!form.unknown && (
        <Action
          title={
            confirmed
              ? "✓ Plan audience reviewed"
              : "I reviewed this plan and audience"
          }
          selected={confirmed}
          disabled={form.busy}
          onPress={form.toggleConfirmed}
        />
      )}
      {form.unknown && (
        <Text style={ui.body}>
          Result unknown. The original plan, audience and retry identity are
          frozen. Retry the same submission or discard it and review current
          information.
        </Text>
      )}
      {!!(form.limit || form.error) && (
        <StatusNotice tone="error">{form.limit || form.error}</StatusNotice>
      )}
      <Action
        title={
          form.unknown
            ? "Retry original plan submission"
            : "Save development plan"
        }
        primary
        disabled={!form.canSave}
        onPress={() => void form.save()}
      />
      {form.unknown && (
        <Action
          title="Discard attempt and review current plan"
          disabled={form.busy}
          onPress={form.discard}
        />
      )}
    </Sheet>
  );
}
function MentorReview({
  plan: latestPlan,
  onCommitted,
  onClose,
  onSaved,
}: {
  plan: DevelopmentPlan;
  onCommitted?: (id: string) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const form = useMentorFeedback({ plan: latestPlan, onCommitted, onSaved });
  const { plan, shown } = form;
  return (
    <Sheet title="Mentor feedback" onClose={onClose} busy={form.busy}>
      <Text style={ui.body}>
        {plan.title} · reviewed version {plan.version} · Employee {plan.ownerId}{" "}
        · Mentor {plan.mentorId}
      </Text>
      <Text style={ui.body}>
        {plan.careerRole} · {plan.careerLevel} · Competencies:{" "}
        {plan.competencyIds.join(", ")}
      </Text>
      <Text style={ui.body}>{plan.objective}</Text>
      {plan.learningActions.map((line, i) => (
        <Text key={i} style={ui.body}>
          {line}
        </Text>
      ))}
      <Text style={ui.body}>{plan.evidenceNote}</Text>
      <Text style={ui.body}>
        Share constructive observations and a next step with the employee. This
        does not approve tasks, measure a business goal or change career or
        permission roles.
      </Text>
      <Field
        label="Mentor observations"
        value={shown.feedback}
        disabled={form.locked}
        multiline
        onChange={(words) => form.set("feedback", words)}
      />
      <Field
        label="Next development step"
        value={shown.nextStep}
        disabled={form.locked}
        multiline
        onChange={(words) => form.set("nextStep", words)}
      />
      {!!form.error && (
        <StatusNotice tone="error">{form.error}</StatusNotice>
      )}
      <Action
        title={
          form.unknown
            ? "Retry original mentor feedback"
            : "Publish mentor feedback"
        }
        primary
        disabled={!form.canSend}
        onPress={() => void form.send()}
      />
      {form.unknown && (
        <Action
          title="Discard feedback attempt and review latest"
          disabled={form.busy}
          onPress={form.discard}
        />
      )}
    </Sheet>
  );
}
