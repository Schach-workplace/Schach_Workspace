import { capacityValid } from "./peopleCapacity";
import PeopleProjection from "./PeopleProjection";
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
import {
  DiscardPeopleAttempt,
  PeopleField,
  PeopleMembershipFields,
} from "./PeopleControls";
import { copy as copyStyle } from "./copy";
import { usePresets } from "./features/people/presets/usePresets";
import { notAvailableText } from "./features/shell/accessRule";
export default function PeoplePresetEditor() {
  const presets = usePresets();
  const { context, list, templates, taskTemplates, draft, setDraft, ready, saved, attempt, load } = presets;
  const locked = !!attempt || !ready;
  const access = context.error ? context : list;
  const saveError = presets.problem;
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
            disabled={!!attempt}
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
              disabled={!!attempt}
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
        disabled={!!attempt}
      />
      <PeopleField
        label="Preset description"
        value={draft.description}
        onChange={(description) => setDraft({ ...draft, description })}
        disabled={!!attempt}
        multiline
      />
      <SectionHeading title="Access defaults" />
      <PeopleMembershipFields
        authoredDisabled={!!attempt}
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
            attempt
              ? "Retry the same submission"
              : "Save reviewed preset"
          }
          primary
          disabled={
            !ready ||
            presets.busy ||
            (!attempt &&
              (!draft.name.trim() || !capacityValid(draft.membership)))
          }
          onPress={() => void presets.save()}
        />
        {attempt && <DiscardPeopleAttempt disabled={presets.busy} onDiscard={presets.abandon} />}
      </Box>
    </Page>
  );
}
