import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import {
  COMPANY_TIMEZONES,
  companyLogoPath,
  fiscalMonthLabel,
} from "../../shared/companySettings";
import { FINANCE_CURRENCIES } from "../../shared/finance/money";
import { Action, Sheet, ui } from "./ConnectUI";
import {
  FilterBar,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { Page, useWorkspace, type WorkCompany } from "./Workspace";
import { useActionNotice, useFeedback } from "./feedback";
import { client } from "./client";
import { canAdmin } from "./taskCollaboration";
import { confirmAction } from "./confirmAction";
import { copy } from "./copy";
import { authorizeCompanyLogoFile, companyFileIntent } from "./capture";

const months = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1),
  label: fiscalMonthLabel(index + 1),
}));
const currencies = FINANCE_CURRENCIES.map((value) => ({ value, label: value }));
const logoTypes = ["image/png", "image/jpeg"];

const fields = [
  { key: "name", label: "Company name", maxLength: 120 },
  { key: "slug", label: "Company identifier", maxLength: 60 },
  { key: "industry", label: "Industry", maxLength: 160 },
  { key: "color", label: "Brand colour (hex)", maxLength: 7 },
] as const;

function companyFields(company: WorkCompany, name = "") {
  return {
    name: company.name ?? name,
    slug: company.slug ?? "",
    industry: company.industry ?? "",
    color: company.color ?? "#F97316",
    timezone: company.timezone,
    currency: company.currency,
    fiscalYearStartMonth: company.fiscalYearStartMonth ?? 4,
  };
}

export default function CompanySettingsScreen() {
  const w = useWorkspace();
  const feedback = useFeedback();
  const current = useRef(w);
  const picking = useRef(false);
  const alive = useRef(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoResult, setLogoResult] = useState<{
    company: string;
    text: string;
    error: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    current.current = w;
  }, [w]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function chooseLogo() {
    if (
      picking.current ||
      !w.session ||
      !w.foreground ||
      !w.work ||
      !canAdmin(w.work)
    )
      return;
    const intent = companyFileIntent(
      client.endpoint,
      w.company,
      w.session.user.id,
      w.policyEpoch,
    );
    picking.current = true;
    setLogoBusy(true);
    setLogoResult(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: logoTypes,
        copyToCacheDirectory: true,
      });
      if (picked.canceled) return;
      const asset = picked.assets[0];
      const file = asset.file ?? new File(asset.uri);
      try {
        if (!file.size || file.size > 2 * 1024 * 1024)
          throw Error("Choose a nonempty logo no larger than 2 MB.");
        await authorizeCompanyLogoFile(intent);
        if (!alive.current) return;
        await client.appendFile(
          companyLogoPath(intent.companyId),
          file,
          asset.name,
          "PUT",
        );
        if (!alive.current || current.current.company !== intent.companyId)
          return;
        await current.current.refresh();
        if (
          alive.current &&
          current.current.company === intent.companyId &&
          !feedback("Company logo saved.")
        )
          setLogoResult({
            company: intent.companyId,
            text: "Company logo saved.",
            error: false,
          });
      } finally {
        if (
          file instanceof File &&
          file.uri.startsWith(Paths.cache.uri) &&
          file.exists
        )
          file.delete();
      }
    } catch (failure) {
      if (alive.current && current.current.company === intent.companyId) {
        const message = failure instanceof Error
          ? failure.message
          : "Unable to save the company logo.";
        if (!feedback(message, "error"))
          setLogoResult({ company: intent.companyId, text: message, error: true });
      }
    } finally {
      picking.current = false;
      if (alive.current) setLogoBusy(false);
    }
  }
  return (
    <Page safeBottom preserveMounted showsVerticalScrollIndicator={false}>
      <ScreenHeading title="Company settings" />
      {logoResult?.company === w.company && (
        <StatusNotice tone={logoResult.error ? "error" : "success"}>
          {logoResult.text}
        </StatusNotice>
      )}
      {w.work && (
        <CompanyDetails
          key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`}
          logoBusy={logoBusy}
          chooseLogo={() => void chooseLogo()}
        />
      )}
    </Page>
  );
}

function CompanyDetails({
  logoBusy,
  chooseLogo,
}: {
  logoBusy: boolean;
  chooseLogo: () => void;
}) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const work = w.work!;
  const companyName = w.session?.companies.find(
    (company) => company.id === w.company,
  )?.name;
  const current = companyFields(work.company, companyName);
  const editable = canAdmin(work);
  const financeLocked = !!(work.budgets?.length || work.expenses?.length);
  const [editor, setEditor] = useState<{
    create: boolean;
    initial: typeof current;
    draft: typeof current;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useActionNotice();
  const pending = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function run(action: (stillCurrent: () => boolean) => Promise<void>) {
    if (!alive.current || pending.current || !w.foreground || !w.session)
      return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const generation = client.generation;
    const stillCurrent = () =>
      alive.current && client.generation === generation;
    try {
      await action(stillCurrent);
    } catch (failure) {
      if (stillCurrent()) {
        const message = failure instanceof Error
          ? failure.message
          : "Unable to save company settings.";
        setError(message);
        feedback(message, "error");
      }
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function edit(create: boolean) {
    const initial = create
      ? companyFields({ id: "", timezone: current.timezone, currency: "INR" })
      : current;
    setError("");
    setEditor({ create, initial, draft: initial });
  }

  function change<K extends keyof typeof current>(
    key: K,
    value: (typeof current)[K],
  ) {
    setEditor((existing) =>
      existing
        ? { ...existing, draft: { ...existing.draft, [key]: value } }
        : existing,
    );
  }

  function save() {
    if (
      !editor ||
      !(editor.create ? w.session?.user.isPlatformAdmin : editable)
    )
      return;
    const { create, draft, initial } = editor;
    const values = {
      ...draft,
      name: draft.name.trim(),
      slug: draft.slug.trim(),
    };
    const entries = Object.entries(values) as [
      keyof typeof current,
      string | number,
    ][];
    const body = Object.fromEntries(
      entries.filter(([key, value]) => create || value !== initial[key]),
    );
    if (!Object.keys(body).length) {
      setEditor(null);
      return;
    }
    void run(async (stillCurrent) => {
      await client.request(
        create ? "/companies" : `/companies/${encodeURIComponent(w.company)}`,
        create ? "POST" : "PATCH",
        body,
      );
      if (!stillCurrent()) return;
      setEditor(null);
      await w.reloadSession();
      if (!stillCurrent()) return;
      if (!create) await w.refresh();
      if (stillCurrent())
        setNotice(
          create
            ? "Company added. Select it under Your companies."
            : "Company details saved.",
        );
    });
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
    void run(async (stillCurrent) => {
      await client.request(companyLogoPath(w.company), "DELETE");
      if (!stillCurrent()) return;
      await w.refresh();
      if (stillCurrent()) setNotice("Company logo removed.");
    });
  }

  const facts = [
    ["Company identifier", current.slug],
    ["Timezone", current.timezone],
    ["Currency", current.currency],
    ["Financial year starts", fiscalMonthLabel(current.fiscalYearStartMonth)],
    [
      "Active members",
      String(work.people.filter((person) => person.active).length),
    ],
  ];
  return (
    <Box style={copy.stack}>
      {!!error && !editor && <StatusNotice tone="error">{error}</StatusNotice>}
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
          <Action
            title="Edit details"
            disabled={busy}
            onPress={() => edit(false)}
          />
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
      <Surface>
        <SectionHeading title="Your companies" />
        {w.session?.companies.map((company) => (
          <Action
            key={company.id}
            title={company.name}
            selected={company.id === w.company}
            disabled={busy || company.id === w.company}
            onPress={() => void run(async stillCurrent => {
              const confirmed = await confirmAction({
                title: "Switch company?",
                description: `Open ${company.name}? Switching clears unsaved forms${w.call ? " and ends your call" : ""}.`,
                confirmLabel: "Switch company",
              });
              if (confirmed && stillCurrent()) w.switchCompany(company.id);
            })}
          />
        ))}
        {w.session?.user.isPlatformAdmin && (
          <Action
            title="Add company"
            primary
            disabled={busy}
            onPress={() => edit(true)}
          />
        )}
      </Surface>
      {editable && (
        <Surface>
          <SectionHeading title="Recurring work and reminders" />
          <Action
            title="Process now"
            disabled={busy}
            onPress={() =>
              void run(async (stillCurrent) => {
                const result = await client.request<{
                  created?: number;
                  reminders?: number;
                }>(
                  `/companies/${encodeURIComponent(w.company)}/automations/run`,
                  "POST",
                  {},
                );
                if (!stillCurrent()) return;
                await w.refresh();
                if (stillCurrent())
                  setNotice(
                    `${result.created ?? 0} tasks created and ${result.reminders ?? 0} reminders processed.`,
                  );
              })
            }
          />
        </Surface>
      )}
      {editor && (
        <Sheet
          title={editor.create ? "Add company" : "Edit company details"}
          busy={busy}
          onClose={() => setEditor(null)}
        >
          {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
          {fields.map(({ key, label, maxLength }) => (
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
            </Box>
          ))}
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
            disabled={
              !editor.draft.name.trim() ||
              !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(editor.draft.slug) ||
              !/^#[0-9a-f]{6}$/i.test(editor.draft.color)
            }
            onPress={save}
          />
        </Sheet>
      )}
    </Box>
  );
}
