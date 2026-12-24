// The old form for the company details, the logo and a new company, at the address /company/edit. It stays until
// CompanyEdit has a picture (M11-T08.3). The page Company settings is features/company/CompanySettingsScreen.tsx.
import { useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import {
  COMPANY_TIMEZONES,
  fiscalMonthLabel,
} from "../../shared/companySettings";
import { FINANCE_CURRENCIES } from "../../shared/finance/money";
import { Action, Sheet, ui } from "./ConnectUI";
import {
  CHANGED_BY_OTHERS,
  companyChanges,
  companyFields,
  companyProblem,
  companyProblems,
  useCompany,
  useCompanyLogo,
  withNewest,
  type CompanyProblem,
  type CompanyValues,
  type VersionedCompany,
} from "./features/company/useCompany";
import {
  FilterBar,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { Page, useWorkspace } from "./Workspace";
import { useActionNotice, useFeedback } from "./feedback";
import { canAdmin } from "./taskCollaboration";
import { confirmAction } from "./confirmAction";
import { copy } from "./copy";

const months = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1),
  label: fiscalMonthLabel(index + 1),
}));
const currencies = FINANCE_CURRENCIES.map((value) => ({ value, label: value }));

const fields = [
  { key: "name", label: "Company name", maxLength: 120 },
  { key: "slug", label: "Company identifier", maxLength: 60 },
  { key: "industry", label: "Industry", maxLength: 160 },
  { key: "color", label: "Brand colour (hex)", maxLength: 7 },
] as const;

export type CompanyDetailsProps = {
  adding?: boolean; // open the form for a new company at once
  onBack?: () => void;
};

export default function CompanySettingsScreen({ adding = false, onBack }: CompanyDetailsProps) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const logo = useCompanyLogo(w);
  const [logoResult, setLogoResult] = useState<{
    company: string;
    text: string;
    error: boolean;
  } | null>(null);

  async function chooseLogo() {
    setLogoResult(null);
    const outcome = await logo.choose();
    if (outcome.state === "stopped") return;
    const error = outcome.state === "failed";
    const text = error
      ? companyProblem(outcome.error, "Unable to save the company logo.").text
      : "Company logo saved.";
    if (!feedback(text, error ? "error" : "success"))
      setLogoResult({ company: w.company, text, error });
  }
  return (
    <Page safeBottom preserveMounted showsVerticalScrollIndicator={false}>
      <ScreenHeading title="Company details" />
      {logoResult?.company === w.company && (
        <StatusNotice tone={logoResult.error ? "error" : "success"}>
          {logoResult.text}
        </StatusNotice>
      )}
      {w.work && (
        <CompanyDetails
          key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`}
          adding={adding}
          logoBusy={logo.busy}
          chooseLogo={() => void chooseLogo()}
        />
      )}
      {onBack && <Action title="Back to company settings" onPress={onBack} />}
    </Page>
  );
}

type Editor = {
  create: boolean;
  initial: CompanyValues;
  draft: CompanyValues;
  version?: number;
  changed?: boolean; // by another person, while the form was open
};

function CompanyDetails({
  adding,
  logoBusy,
  chooseLogo,
}: {
  adding: boolean;
  logoBusy: boolean;
  chooseLogo: () => void;
}) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const work = w.work!;
  const { version }: VersionedCompany = work.company;
  const companyName = w.session?.companies.find(
    (company) => company.id === w.company,
  )?.name;
  const current = companyFields(work.company, companyName);
  const editable = canAdmin(work);
  const mayAdd = !!w.session?.user.isPlatformAdmin;
  const financeLocked = !!(work.budgets?.length || work.expenses?.length);
  const empty = companyFields({ id: "", timezone: current.timezone, currency: "INR" });
  const [editor, setEditor] = useState<Editor | null>(
    adding && mayAdd ? { create: true, initial: empty, draft: empty } : null,
  );
  const [error, setError] = useState<CompanyProblem | null>(null);
  const [notice, setNotice] = useActionNotice();
  const company = useCompany(w);
  const { busy } = company;

  if (editor && !editor.create && !busy && editor.version !== version)
    setEditor({
      create: false,
      initial: current,
      draft: withNewest(editor.draft, editor.initial, current),
      version,
      changed: true,
    });

  function fail(problem: CompanyProblem) {
    setError(problem);
    feedback(problem.text, "error");
  }

  function edit() {
    setError(null);
    setEditor({ create: false, initial: current, draft: current, version });
  }

  function change<K extends keyof CompanyValues>(key: K, value: CompanyValues[K]) {
    setEditor((existing) =>
      existing
        ? { ...existing, draft: { ...existing.draft, [key]: value } }
        : existing,
    );
  }

  async function save() {
    if (!editor || !(editor.create ? mayAdd : editable)) return;
    const { create, draft, initial } = editor;
    const changes = companyChanges(draft, initial, create);
    if (!Object.keys(changes).length) {
      setEditor(null);
      return;
    }
    setError(null);
    setNotice("");
    const outcome = await company.save({
      create,
      changes,
      version: editor.version,
      onSaved: () => setEditor(null),
    });
    if (outcome.state === "failed") fail(companyProblem(outcome.error));
    if (outcome.state === "done")
      setNotice(
        create
          ? "Company added. Open it with Switch company."
          : "Company details saved.",
      );
  }

  async function removeLogo() {
    if (
      !editable ||
      !(await confirmAction({
        title: "Remove company logo?",
        description: "Workspace will display the company initial instead.",
        confirmLabel: "Remove logo",
      }))
    )
      return;
    setError(null);
    setNotice("");
    const outcome = await company.removeLogo();
    if (outcome.state === "failed")
      fail(companyProblem(outcome.error, "Unable to remove the company logo."));
    if (outcome.state === "done") setNotice("Company logo removed.");
  }

  const facts = [
    ["Company identifier", current.slug],
    ["Timezone", current.timezone],
    ["Currency", current.currency],
    ["Financial year starts", fiscalMonthLabel(current.fiscalYearStartMonth)],
  ];
  const problems: ReturnType<typeof companyProblems> = editor ? companyProblems(editor.draft) : {};
  const formError = error && !error.field ? error.text : editor?.changed ? CHANGED_BY_OTHERS : "";
  return (
    <Box style={copy.stack}>
      {!!error && !editor && <StatusNotice tone="error">{error.text}</StatusNotice>}
      {!!notice && <StatusNotice tone="success">{notice}</StatusNotice>}
      <Surface>
        <SectionHeading
          title={current.name}
          description={current.industry || undefined}
        />
        {facts.map(([label, value]) => (
          <Box
            key={label}
            accessible
            accessibilityLabel={`${label}, ${value}`}
          >
            <Text style={mobileUI.filterLabel}>{label}</Text>
            <Text style={copy.text}>{value}</Text>
          </Box>
        ))}
        {editable && (
          <Action title="Edit details" disabled={busy} onPress={edit} />
        )}
        {editable && (
          <Box style={copy.stack}>
            <Text style={mobileUI.secondary}>
              Company logo · PNG or JPEG, up to 2 MB.
            </Text>
            <Box style={ui.row}>
              <Action
                title={work.company.logoId ? "Replace logo" : "Upload logo"}
                disabled={busy || logoBusy}
                onPress={chooseLogo}
              />
              {!!work.company.logoId && (
                <Action
                  title="Remove logo"
                  disabled={busy || logoBusy}
                  onPress={() => void removeLogo()}
                />
              )}
            </Box>
          </Box>
        )}
      </Surface>
      {editor && (
        <Sheet
          title={editor.create ? "Add company" : "Edit company details"}
          busy={busy}
          onClose={() => setEditor(null)}
        >
          {!!formError && <StatusNotice tone="error">{formError}</StatusNotice>}
          {fields.map(({ key, label, maxLength }) => {
            const changed = editor.draft[key] !== editor.initial[key];
            const problem =
              (changed ? problems[key] : undefined) ??
              (error?.field === key ? error.text : "");
            return (
              <Box key={key}>
                <Text style={mobileUI.filterLabel}>{label}</Text>
                <TextInput
                  value={editor.draft[key]}
                  onChangeText={(value) => change(key, value)}
                  style={ui.input}
                  accessibilityLabel={label}
                  editable={!busy}
                  maxLength={maxLength}
                  autoCapitalize={
                    key === "slug" || key === "color" ? "none" : "sentences"
                  }
                />
                {!!problem && <StatusNotice tone="error">{problem}</StatusNotice>}
              </Box>
            );
          })}
          <FilterBar
            label="Timezone"
            value={editor.draft.timezone}
            options={[...new Set([current.timezone, ...COMPANY_TIMEZONES])].map(
              (value) => ({ value, label: value }),
            )}
            disabled={busy}
            onChange={(value) => change("timezone", value)}
          />
          {!editor.create && financeLocked ? (
            <StatusNotice>
              Currency and financial year are locked after the first budget or
              expense.
            </StatusNotice>
          ) : (
            <>
              <FilterBar
                label="Currency"
                options={currencies}
                value={editor.draft.currency}
                disabled={busy}
                onChange={(value) => change("currency", value)}
              />
              <FilterBar
                label="Financial year starts"
                options={months}
                value={String(editor.draft.fiscalYearStartMonth)}
                disabled={busy}
                onChange={(value) =>
                  change("fiscalYearStartMonth", Number(value))
                }
              />
            </>
          )}
          <Action
            title={editor.create ? "Create company" : "Save company details"}
            primary
            busy={busy}
            disabled={Object.keys(problems).length > 0}
            onPress={() => void save()}
          />
        </Sheet>
      )}
    </Box>
  );
}
