// M11-T30.2 and .4: one development plan: steps, facts, mentor and feedback.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { DevelopmentDetailResult, DevelopmentPilot } from "../../../../shared/growth/types";
import { Avatar } from "../../ui/Avatar";
import { FoldCard } from "../../ui/FoldCard";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { avatar, border, color, space, text } from "../../ui/theme";
import { Timeline } from "../../ui/Timeline";
import type { WorkData } from "../shell/workspaceTypes";
import { instantDay } from "../tasks/taskDetailWords";
import { levelWord, newestFirst, planFacts, readersWords } from "./developmentWords";
import { PlanSteps } from "./PlanSteps";

export type PlanDetailsProps = {
  detail: DevelopmentDetailResult;
  pilots: readonly DevelopmentPilot[];
  work: WorkData;
  /** Opens the form. Without it the person cannot change the mentor. */
  onChooseMentor?: () => void;
  onReadAgain: () => void;
};

export function PlanDetails({ detail, pilots, work, onChooseMentor, onReadAgain }: PlanDetailsProps) {
  const { plan, reviews } = detail;
  const [open, setOpen] = useState(false);
  const [now] = useState(() => new Date());
  const mine = plan.ownerId === work.me.id;
  const zone = work.company.timezone || "Asia/Kolkata";
  const find = (id: string) => work.people.find((person) => person.id === id);

  const personRow = (id: string) => {
    const person = find(id);
    if (!person) return <ListRow first title="Somebody who left the company" />;
    return (
      <ListRow
        first
        lead={<Avatar person={person} size={avatar.people} decorative />}
        title={person.name}
        second={person.title || undefined}
        spokenLabel={[person.name, person.title].filter(Boolean).join(", ")}
        testID="development-person"
        onPress={() => router.push({ pathname: "/people/[id]", params: { id: person.id, company: work.company.id } })}
      />
    );
  };

  return (
    <>
      {plan.state === "archived" ? (
        <View style={styles.around}>
          <Notice text="This is an older plan. It is archived." />
        </View>
      ) : null}
      {mine ? null : (
        <>
          <SectionTitle title="Whose plan" />
          {personRow(plan.ownerId)}
        </>
      )}

      <PlanSteps plan={plan} canTick={mine && detail.canEdit && plan.state !== "archived"} onReadAgain={onReadAgain} />

      <View style={styles.around}>
        <FoldCard
          title="About this plan"
          summary={`${plan.careerRole}, ${levelWord(plan.careerLevel)}`}
          open={open}
          onToggle={() => setOpen((shown) => !shown)}
        >
          {planFacts(detail, pilots).map(({ label, value }) => (
            <View key={label} accessible accessibilityLabel={`${label}, ${value}`}>
              <Text style={styles.label}>{label}</Text>
              <Text style={styles.value}>{value}</Text>
            </View>
          ))}
        </FoldCard>
      </View>

      {mine ? (
        <>
          <SectionTitle title="Your mentor" />
          {plan.mentorId ? (
            personRow(plan.mentorId)
          ) : (
            <ListRow
              first
              lead={<IconBox icon={icons.person} box={avatar.people} />}
              title="No mentor yet"
              trail={onChooseMentor ? "Choose" : undefined}
              spokenLabel={onChooseMentor ? "No mentor yet. Choose" : "No mentor yet"}
              testID="development-choose-mentor"
              onPress={onChooseMentor}
            />
          )}
        </>
      ) : null}

      {plan.mentorId || reviews.length ? (
        <>
          <SectionTitle title={mine ? "From your mentor" : "Feedback"} />
          {reviews.length ? (
            <View style={styles.lined}>
              <Timeline
                items={newestFirst(reviews).map((review) => ({
                  id: review.id,
                  icon: icons.message,
                  title: "Feedback",
                  person: find(review.mentorId)?.name,
                  time: instantDay(review.createdAt, zone, now),
                  detail: `${review.feedback}\n\nNext step: ${review.nextStep}`,
                }))}
              />
            </View>
          ) : (
            <Text style={styles.under}>No feedback yet.</Text>
          )}
        </>
      ) : null}

      <Text style={styles.readers}>
        {readersWords(plan, work.me.id, find(plan.ownerId)?.name ?? "the person of this plan")}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  around: { paddingTop: space.lg, paddingHorizontal: space.lg },
  lined: { borderTopWidth: border.line, borderTopColor: color.line },
  label: { ...text.meta, color: color.sub },
  value: { ...text.longText, color: color.ink },
  under: { ...text.note, color: color.sub, paddingHorizontal: space.lg },
  readers: { ...text.note, color: color.sub, paddingVertical: space.lg, paddingHorizontal: space.lg },
});
