// No drawing: follows NewExpense
// M11-T29.2: write a guide, change it, archive it and restore it. The writer never sees Publish: only the reviewer does.
import { useState } from "react";
import type { KnowledgeArticle, KnowledgePilot } from "../../../../shared/knowledge/types";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { DateChoice } from "../../ui/DateChoice";
import { Field, FieldFrame } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { Tick } from "../../ui/Tick";
import { companyDate } from "../../workDates";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { allowedCollaborators, allowedReviewers, asChoices } from "../tasks/taskPeople";
import { FormPage } from "./FormPage";
import { guideReaders, sentence } from "./guideWords";
import { GUIDE_MOST, useGuideForm, type GuideField, type GuideSaved } from "./useGuideForm";

const AREAS: readonly { id: KnowledgePilot; label: string }[] = [
  { id: "engineering", label: "Engineering" },
  { id: "office", label: "Office" },
  { id: "field", label: "Site" },
  { id: "all", label: "Everybody" },
];

export type GuideFormScreenProps = {
  article?: KnowledgeArticle; // the newest version. Without it: a new guide
  onClose: () => void;
  /** The server saved it. The rest of the app reads again only after this. */
  onCommitted: (saved: GuideSaved) => void;
  onSaved?: () => void;
};

export function GuideFormScreen({ article, onClose, onCommitted, onSaved }: GuideFormScreenProps) {
  const { work, session } = useWorkspace();
  const form = useGuideForm({ article, onCommitted, onSaved });
  const { source, shown, locked, set } = form;
  const [tried, setTried] = useState(false);
  const [areaOpen, setAreaOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const me = session?.user.id ?? "";
  const zone = work?.company.timezone || "Asia/Kolkata";
  const reviewers = work ? asChoices(work, allowedReviewers(work, me)) : [];
  const readers = work
    ? asChoices(work, allowedCollaborators(work).filter(({ id }) => id !== me && id !== shown.reviewerId))
    : [];
  const who = guideReaders(shown, "the reviewer", work?.people ?? []);
  const errorOf = (field: GuideField) => {
    const problem = form.problems.find((one) => one.field === field);
    // Too many people is said at once, what is only missing after the first try
    return problem && (tried || field === "readerIds") ? problem.text : undefined;
  };

  return (
    <FormPage
      page={article ? "/knowledge/[id]" : "/knowledge"}
      id={article?.id}
      title={article ? "Edit guide" : "New guide"}
      thing="guide"
      form={form}
      note={sentence(who)}
      saveLabel="Save draft"
      testID="guide-form"
      onTried={() => setTried(true)}
      onClose={onClose}
    >
      {source?.state === "archived" ? (
        <Notice text="This guide is archived. When you save it, it is a draft again." />
      ) : source?.state === "published" ? (
        <Notice text="When you save it, the guide is a draft again. Others can read it only after the next check." />
      ) : null}
      <Field
        label="Title"
        required
        maxLength={GUIDE_MOST.title}
        editable={!locked}
        value={shown.title}
        onChangeText={(title) => set({ title })}
        error={errorOf("title")}
        testID="guide-title"
      />
      <Field
        label="Text"
        required
        multiline
        maxLength={GUIDE_MOST.body}
        help="Start each step with a number: 1. Look at the drawing."
        editable={!locked}
        value={shown.body}
        onChangeText={(body) => set({ body })}
        error={errorOf("body")}
        testID="guide-body"
      />
      <SelectField
        label="Area"
        required
        value={AREAS.find(({ id }) => id === shown.pilot)?.label ?? shown.pilot}
        onPress={() => setAreaOpen(true)}
      />
      <PersonPicker
        label="Who checks it"
        required
        people={reviewers}
        value={shown.reviewerId ? [shown.reviewerId] : []}
        help="You cannot check your own guide."
        error={errorOf("reviewerId")}
        onChange={([reviewerId = ""]) =>
          // The reviewer can read it anyway
          set({ reviewerId, readerIds: shown.readerIds.filter((id) => id !== reviewerId) })
        }
      />
      <DateChoice
        label="Check again on"
        required
        value={shown.reviewDueDate}
        onChange={(reviewDueDate) => set({ reviewDueDate })}
        timeZone={zone}
        min={companyDate(new Date(), zone)}
        sheetTitle="Pick the day of the next check"
        help="After this day nobody finds the guide until it is checked again."
        error={errorOf("reviewDueDate")}
      />
      <FieldFrame label="Who can read it" required>
        <Card flush>
          <RadioRow
            label="Everybody in the company"
            selected={shown.audience === "company"}
            onPress={() => set({ audience: "company", readerIds: [] })}
          />
          <RadioRow
            label="Chosen people"
            detail="You and the reviewer can always read it"
            selected={shown.audience === "selected"}
            onPress={() => set({ audience: "selected" })}
          />
        </Card>
      </FieldFrame>
      {shown.audience === "selected" ? (
        <PersonPicker
          label="Readers"
          multiple
          people={readers}
          value={shown.readerIds}
          error={errorOf("readerIds")}
          onChange={(readerIds) => set({ readerIds })}
        />
      ) : null}
      <Notice
        text={`After saving, the reviewer must check it. Then ${who} can read it. A draft is only for you and the reviewer.`}
      />
      {form.unknown ? null : (
        <Card flush>
          <Tick label="I looked who can read it" on={form.confirmed} onChange={form.setConfirmed} />
        </Card>
      )}
      {!source || locked ? null : source.state === "archived" ? (
        <Button
          label="Restore guide"
          icon={icons.undo}
          testID="guide-restore"
          onPress={() => void form.changeState("draft")}
        />
      ) : (
        <Button
          label="Archive guide"
          icon={icons.history}
          testID="guide-archive"
          onPress={() => setArchiving(true)}
        />
      )}

      <TaskChoiceSheet
        open={areaOpen}
        title="Area"
        choices={AREAS}
        value={[shown.pilot]}
        onChange={([id]) => {
          const area = AREAS.find((one) => one.id === id);
          if (area) set({ pilot: area.id });
        }}
        onClose={() => setAreaOpen(false)}
      />
      <ConfirmSheet
        open={archiving}
        title="Archive this guide?"
        detail={`Nobody finds it any more, only you and the reviewer. You can restore it later.${
          form.typed ? " What you changed here is not saved." : ""
        }`}
        confirmLabel="Archive guide"
        confirmIcon={icons.history}
        onConfirm={() => {
          setArchiving(false);
          void form.changeState("archived");
        }}
        onClose={() => setArchiving(false)}
      />
    </FormPage>
  );
}
