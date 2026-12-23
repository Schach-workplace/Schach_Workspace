import { entityRecoveryError } from "../../shared/business/recoveryCopy";
import { capacityValid, membershipForSubmission } from "./peopleCapacity";
import PeopleProjection from "./PeopleProjection";
import { useEffect, useEffectEvent, useState } from "react";
import { Text, Box } from "./GluestackUI";
import Page from "./PeoplePage";
import { Action } from "./ConnectUI";
import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useRamInput } from "./ramInput";
import {
  usePeopleRead,
  usePeopleMutation,
  emptyMembership,
  type PeopleContext,
  type PeoplePreset,
} from "./people";
import {
  DiscardPeopleAttempt,
  PeopleField,
  PeopleMembershipFields,
} from "./PeopleControls";
import type { TaskTemplateView } from "../../shared/business/types";
import { copy as copyStyle } from "./copy";
import { notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
const blankPreset = () => ({
  id: "",
  version: 1,
  name: "",
  description: "",
  archived: false,
  membership: emptyMembership(),
  templateIds: [] as string[],
});
export default function PeoplePresetEditor() {
  const context = usePeopleRead<PeopleContext>("/people/context");
  const list = usePeopleRead<{ items: PeoplePreset[] }>("/people/presets");
  const templates = usePeopleRead<{ templates: TaskTemplateView[] }>(
    "/task-templates",
  );
  const [draft, setDraft, retire] = useRamInput(
    "$people-preset",
    "draft",
    blankPreset,
  );
  const [opened, setOpened] = useState(blankPreset);
  const action = usePeopleMutation("$people-preset");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const ready = context.ready && list.ready;
  const locked = !!action.attempt || !ready;
  const access = context.error ? context : list;
  const saveError = error || action.error;
  const taskTemplates = templates.ready
    ? (templates.data?.templates ?? []).filter(
        (t) => t.kind === "task" && !t.archived,
      )
    : [];
  const sent = useUnsavedForm(
    ![
      blankPreset(),
      opened,
      list.data?.items.find((p) => p.id === draft.id),
    ].some((p) => JSON.stringify(p) === JSON.stringify(draft)),
  );
  // The selected preset was copied into the form
  const refused = context.denied || list.denied;
  const [wasRefused, setWasRefused] = useState(false);
  if (!!refused !== wasRefused) {
    setWasRefused(!!refused);
    if (refused) {
      setOpened(blankPreset());
      setSaved(false);
      setError("");
    }
  }
  const dropDraft = useEffectEvent(() => {
    action.abandon();
    retire();
  });
  useEffect(() => {
    if (refused) dropDraft();
  }, [refused]);
  function load(p?: PeoplePreset) {
    action.abandon();
    const next = p ? { ...p } : blankPreset();
    setOpened(next);
    setDraft(next);
    setSaved(false);
  }
  async function save() {
    if (!action.attempt && !capacityValid(draft.membership)) return;
    try {
      await action.execute(
        action.attempt?.target?.path ??
          "/people/presets" + (draft.id ? "/" + draft.id : ""),
        action.attempt?.payload ?? {
          name: draft.name,
          description: draft.description,
          membership: membershipForSubmission(draft.membership),
          templateIds: draft.templateIds,
          archived: draft.archived,
          ...(draft.id ? { expectedVersion: draft.version } : {}),
        },
        action.attempt?.target?.method ?? (draft.id ? "PATCH" : "POST"),
        () => {
          retire(draft);
          sent();
          setSaved(true);
        },
      );
      list.retry();
    } catch (e) {
      setError(entityRecoveryError(e, "preset"));
    }
  }
  return (
    <Page>
      <ScreenHeading
        title="Onboarding presets"
        description="Reuse reviewed access defaults and starting work when onboarding people."
      />
      <Box
        accessibilityElementsHidden={ready}
        importantForAccessibility={ready ? "no-hide-descendants" : "auto"}
        style={ready ? { display: "none" } : undefined}
      >
        {access.error ? (
          <StatusNotice
            tone="error"
            action={
              access.denied ? undefined : (
                <Action title="Retry preset access" onPress={access.retry} />
              )
            }
          >
            {access.denied ? notAvailableText : access.error}
          </StatusNotice>
        ) : (
          <Text style={mobileUI.secondary} accessibilityRole="progressbar">
            Checking current preset access…
          </Text>
        )}
      </Box>
      {!!saveError && <StatusNotice tone="error">{saveError}</StatusNotice>}
      {saved && ready && (
        <StatusNotice tone="success">
          Preset saved. Select it to inspect its current version.
        </StatusNotice>
      )}
      <PeopleProjection current={ready}>
        <Surface>
          <SectionHeading title="Saved presets" />
          <Action
            title="New preset"
            disabled={!!action.attempt}
            onPress={() => load()}
          />
          {!list.data?.items.length && (
            <EmptyState
              title="No presets yet."
              description="Save access defaults here to reuse them later."
            />
          )}
          {list.data?.items.map((p) => (
            <Action
              key={p.id}
              title={p.name + (p.archived ? " · Archived" : "")}
              disabled={!!action.attempt}
              onPress={() => load(p)}
            />
          ))}
        </Surface>
      </PeopleProjection>
      <SectionHeading
        title={draft.id ? "Edit selected preset" : "Create a preset"}
      />
      <PeopleField
        label="Preset name"
        value={draft.name}
        onChange={(name) => setDraft({ ...draft, name })}
        disabled={!!action.attempt}
      />
      <PeopleField
        label="Preset description"
        value={draft.description}
        onChange={(description) => setDraft({ ...draft, description })}
        disabled={!!action.attempt}
        multiline
      />
      <SectionHeading title="Access defaults" />
      <PeopleMembershipFields
        authoredDisabled={!!action.attempt}
        value={draft.membership}
        onChange={(membership) => setDraft({ ...draft, membership })}
        context={context.data}
        disabled={locked}
      />
      <SectionHeading title="Optional starting task templates" />
      {!!templates.error && !templates.denied && (
        <StatusNotice
          tone="error"
          action={
            <Action title="Retry task templates" onPress={templates.retry} />
          }
        >
          {templates.error}
        </StatusNotice>
      )}
      {templates.ready && taskTemplates.length === 0 && (
        <Text style={mobileUI.secondary}>
          No authorized task templates are available.
        </Text>
      )}
      {taskTemplates.map((t) => (
        <Action
          key={t.id}
          title={t.name}
          selected={draft.templateIds.includes(t.id)}
          disabled={locked}
          onPress={() =>
            setDraft({
              ...draft,
              templateIds: draft.templateIds.includes(t.id)
                ? draft.templateIds.filter((id) => id !== t.id)
                : [...draft.templateIds, t.id],
            })
          }
        />
      ))}
      {!!draft.id && (
        <Action
          title="Archive this preset"
          selected={draft.archived}
          disabled={locked}
          onPress={() => setDraft({ ...draft, archived: !draft.archived })}
        />
      )}
      <Box style={copyStyle.stack}>
        <Action
          title={
            action.attempt
              ? "Retry the same submission"
              : "Save reviewed preset"
          }
          primary
          disabled={
            !ready ||
            action.busy ||
            (!action.attempt &&
              (!draft.name.trim() || !capacityValid(draft.membership)))
          }
          onPress={() => void save()}
        />
        {action.attempt && (
          <DiscardPeopleAttempt
            disabled={action.busy}
            onDiscard={() => {
              action.abandon();
              setError("");
            }}
          />
        )}
      </Box>
    </Page>
  );
}
