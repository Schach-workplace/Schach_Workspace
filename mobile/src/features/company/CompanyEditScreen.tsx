// No drawing: follows NewTask
// M11-T08.3: the details and the logo of the company, and the same form for a new company. Saving, the logo and the
// rules of the fields are in useCompany.ts.
import { router, usePreventRemove } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { COMPANY_TIMEZONES, fiscalMonthLabel } from "../../../../shared/companySettings";
import { FINANCE_CURRENCIES } from "../../../../shared/finance/money";
import { canAdmin } from "../../taskCollaboration";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { Field, FieldFrame } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SelectField } from "../../ui/SelectField";
import { TextButton } from "../../ui/TextButton";
import { border, color, radius, size, space, text } from "../../ui/theme";
import { keptForms, notSentMessage } from "../shell/keepForm";
import { phoneOffline } from "../shell/connection";
import { PageFrame } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { LockedField } from "../tasks/TaskFormParts";
import { useFormPlaces } from "../tasks/useFormPlaces";
import { CompanyLogo, currencyWords, zoneWords } from "./CompanySettingsScreen";
import {
  CHANGED_BY_OTHERS,
  companyChanges,
  companyFields,
  companyProblem,
  companyProblems,
  useCompany,
  useCompanyLogo,
  withNewest,
  type CompanyField,
  type CompanyValues,
  type VersionedCompany,
} from "./useCompany";

const PAGE = "/company/edit";
const LOCKED = "It cannot change after the first budget or expense.";
const MONTHS = Array.from({ length: 12 }, (_, index) => ({ id: String(index + 1), label: fiscalMonthLabel(index + 1) }));
const CURRENCIES = FINANCE_CURRENCIES.map((id) => ({ id, label: currencyWords(id), words: id }));

const NAMES: Partial<Record<CompanyField, string>> = { name: "Name", slug: "Short name", color: "Colour" };

export type CompanyEditScreenProps = { adding?: boolean }; // a new company

type Logo = { busy: boolean; error: string; choose: () => void };

export function CompanyEditScreen({ adding = false }: CompanyEditScreenProps) {
  const w = useWorkspace();
  const say = useMessage();
  const { work } = w;
  const title = adding ? "Add company" : "Company details";
  const form = adding ? "company/new" : `company/edit:${w.company}`;
  const allowed = work ? (adding ? !!w.session?.user.isPlatformAdmin : canAdmin(work)) : null;

  // The phone shows its files over the app. The form goes away then, so the logo and its result live here
  const picture = useCompanyLogo(w);
  const [logoError, setLogoError] = useState("");
  async function chooseLogo() {
    setLogoError("");
    const outcome = await picture.choose();
    if (outcome.state === "done") say({ kind: "done", title: "Logo saved" });
    if (outcome.state === "failed") {
      const message = notSentMessage(outcome.error, { title: "Logo not saved", tryAgain: () => void chooseLogo() });
      setLogoError([message.title, message.detail].filter(Boolean).join(". "));
      say(message);
    }
  }

  useEffect(() => {
    if (allowed === false) keptForms.drop(form);
  }, [allowed, form]);
  // The form starts with the newest values
  const refresh = useRef(w.refresh);
  useEffect(() => {
    void refresh.current().catch(() => undefined);
  }, []);

  if (!work || !allowed)
    return (
      <PageFrame page={PAGE} title={title} offlineTitle="This form needs internet">
        {/* Until the access is checked, the frame says so */}
        {work ? (
          <ScreenState
            icon={icons.lock}
            title={adding ? "You cannot add a company" : "You cannot change the company"}
            detail={
              adding
                ? "Only the administrator of Workplace can add one."
                : "Only the founder, the CEO and a Company admin can change it."
            }
          />
        ) : null}
      </PageFrame>
    );
  return (
    <CompanyForm
      key={form}
      form={form}
      title={title}
      adding={adding}
      work={work}
      logo={{ busy: picture.busy, error: logoError, choose: () => void chooseLogo() }}
    />
  );
}

interface Kept {
  initial: CompanyValues; // as the server had it: the typed values are compared with it
  version?: number;
  values: CompanyValues;
}
interface Draft extends Kept {
  theirs: readonly CompanyField[]; // what somebody else changed meanwhile
}

type CompanyFormProps = { form: string; title: string; adding: boolean; work: WorkData; logo: Logo };

function CompanyForm({ form, title, adding, work, logo }: CompanyFormProps) {
  const w = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  const actions = useCompany(w);
  const { version }: VersionedCompany = work.company;
  const now = companyFields(work.company, w.session?.companies.find(({ id }) => id === w.company)?.name);

  const [draft, setDraft] = useState<Draft>(() => {
    const start = adding ? companyFields({ id: "", timezone: now.timezone, currency: "INR" }) : now;
    return {
      ...(keptForms.read<Kept>(form) ?? { initial: start, version: adding ? undefined : version, values: start }),
      theirs: [],
    };
  });
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<{ field: CompanyField; value: string; text: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [sheet, setSheet] = useState<"zone" | "currency" | "month" | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [leaving, setLeaving] = useState<{ repeat: () => void } | null>(null);
  const { scroll, content, onPlace, goTo } = useFormPlaces<CompanyField>();

  // Somebody else saved the company. What was typed here moves onto the new values
  if (!adding && !saved && !actions.busy) {
    const { initial, values } = draft;
    const fresh = (Object.keys(now) as CompanyField[]).filter((field) => now[field] !== initial[field]);
    if (fresh.length || version !== draft.version)
      setDraft({
        initial: now,
        version,
        values: withNewest(values, initial, now),
        // Without typed text there is nothing to compare: the form just shows the new values
        theirs: Object.keys(companyChanges(values, initial, false)).length
          ? [...new Set([...draft.theirs, ...fresh.filter((field) => now[field] !== values[field])])]
          : [],
      });
  }

  const { initial, theirs } = draft;
  const locked = !adding && !!(work.budgets?.length || work.expenses?.length);
  // It can be locked while the form is open. Then the choice made here does not count any more
  const values: CompanyValues = locked
    ? { ...draft.values, currency: initial.currency, fiscalYearStartMonth: initial.fiscalYearStartMonth }
    : draft.values;
  const count = Object.keys(companyChanges(values, initial, false)).length;
  const problems: ReturnType<typeof companyProblems> = adding || count ? companyProblems(values) : {};
  const [wrong] = Object.keys(problems) as CompanyField[];
  const errorOf = (field: CompanyField) => {
    if (problems[field] && (tried || values[field] !== initial[field])) return problems[field];
    return refused?.field === field && refused.value === String(values[field]).trim() ? refused.text : undefined;
  };
  /** What another person wrote in a field that was changed here too. */
  const noteOf = (field: CompanyField, theirWords: string) =>
    theirs.includes(field) && values[field] !== initial[field]
      ? `Somebody else changed this to: ${theirWords || "nothing"}. Your change is still here.`
      : undefined;

  const saving = actions.busy && !removing;
  const wrongNote = wrong
    ? String(values[wrong]).trim()
      ? "Check the red text"
      : `${NAMES[wrong]} is missing`
    : refused && errorOf(refused.field)
      ? "Check the red text"
      : "";
  const note = saving
    ? "Saving"
    : wrongNote || (adding ? "Ready to add" : !count ? "Nothing changed" : count === 1 ? "1 change" : `${count} changes`);

  // Kept in the memory of the app: the form goes away while the access is checked again
  useEffect(() => {
    if (count && !saved) keptForms.keep<Kept>(form, { initial: draft.initial, version: draft.version, values: draft.values });
    else keptForms.drop(form);
  }, [form, draft, count, saved]);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The arrow, the Android back key and the swipe of the iPhone
  const freePage = usePreventRemove(count > 0 && !saved, ({ repeat }) => {
    if (keptForms.has(form)) setLeaving({ repeat });
    else repeat();
  });

  const change = (more: Partial<CompanyValues>) =>
    setDraft((old) => ({ ...old, values: { ...old.values, ...more } }));

  // Try again on the red card sends what stands in the form then
  const latest = useRef(() => {});
  async function save() {
    if (!adding && !count) {
      say({ kind: "info", title: "Nothing changed", detail: "Change something first, or go back." });
      return;
    }
    if (wrong) {
      setTried(true);
      goTo(wrong);
      say({ kind: "missing", title: wrongNote, detail: problems[wrong] });
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "No internet", detail: "Your text stays here. Try again when you are online." });
      return;
    }
    setRefused(null);
    let committed = false;
    const outcome = await actions.save({
      create: adding,
      changes: companyChanges(values, initial, adding),
      version: draft.version,
      onSaved: () => {
        committed = true;
        keptForms.drop(form);
        setSaved(true);
        say(
          adding
            ? { kind: "done", title: "Company added", detail: "Open it with Switch company." }
            : { kind: "done", title: "Company details saved", detail: "Everyone can see them now." },
        );
      },
    });
    if (committed) {
      if (!alive.current) return;
      freePage();
      if (router.canGoBack()) router.back();
      else router.dismissTo({ pathname: "/company-settings", params: { company: w.company } });
      return;
    }
    if (outcome.state !== "failed") return;
    const { field, text: words } = companyProblem(outcome.error);
    if (field) {
      setRefused({ field, value: String(values[field]).trim(), text: words });
      goTo(field);
      say({ kind: "missing", title: adding ? "Company not added" : "Company details not saved", detail: words });
    } else if (words === CHANGED_BY_OTHERS)
      say({
        kind: "info",
        title: "Somebody else changed the company",
        detail: "Your changes are still here. Look, then save again.",
      });
    else
      say(
        notSentMessage(outcome.error, {
          title: adding ? "Company not added" : "Company details not saved",
          tryAgain: () => latest.current(),
        }),
      );
  }
  useLayoutEffect(() => {
    latest.current = () => void save();
  });

  async function removeLogo() {
    setRemoveError("");
    const outcome = await actions.removeLogo();
    if (outcome.state === "done") {
      setRemoving(false);
      say({ kind: "done", title: "Logo removed" });
    }
    if (outcome.state === "failed") {
      const message = notSentMessage(outcome.error, { title: "Logo not removed" });
      setRemoveError([message.title, message.detail].filter(Boolean).join(". "));
    }
  }

  const { logoId } = work.company;
  const close = () => setSheet(null);
  const month = fiscalMonthLabel(values.fiscalYearStartMonth);
  const colorError = errorOf("color");

  return (
    <PageFrame
      page={PAGE}
      title={title}
      offlineTitle="This form needs internet"
      scroll={false}
      strip={
        <ActionStrip note={note} noteIcon={icons.record}>
          <Button
            kind="primary"
            label={adding ? "Add company" : "Save"}
            spokenLabel={adding ? undefined : "Save company details"}
            icon={adding ? icons.add : icons.check}
            busy={saving}
            busyLabel={adding ? "Adding…" : "Saving…"}
            testID="company-save"
            onPress={() => void save()}
          />
        </ActionStrip>
      }
    >
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        testID="company-edit"
      >
        <View ref={content} collapsable={false} style={styles.all}>
          {theirs.length ? (
            <Notice
              text="Somebody else changed the company. You see the newest details. Your own changes are still here."
              action={{ label: "OK", onPress: () => setDraft((old) => ({ ...old, theirs: [] })) }}
            />
          ) : null}
          <View pointerEvents={actions.busy ? "none" : "auto"} style={styles.form}>
            {adding ? null : (
              <FieldFrame label="Logo" help="PNG or JPEG, up to 2 MB." error={logo.error || undefined}>
                <Card flush>
                  <CompanyLogo logoId={logoId} name={initial.name} />
                  <View style={styles.logoRow}>
                    {logo.busy ? (
                      <Text accessibilityLiveRegion="polite" style={styles.quiet}>
                        Saving the logo…
                      </Text>
                    ) : (
                      <>
                        {logoId ? null : <Text style={styles.quiet}>No logo yet</Text>}
                        <TextButton
                          label={logoId ? "Change" : "Add"}
                          spokenLabel={logoId ? "Change the logo" : "Add a logo"}
                          testID="company-logo-choose"
                          onPress={logo.choose}
                        />
                        {logoId ? (
                          <TextButton
                            label="Remove"
                            spokenLabel="Remove the logo"
                            testID="company-logo-remove"
                            onPress={() => {
                              setRemoveError("");
                              setRemoving(true);
                            }}
                          />
                        ) : null}
                      </>
                    )}
                  </View>
                </Card>
              </FieldFrame>
            )}

            <View ref={(view) => onPlace("name", view)} collapsable={false}>
              <Field
                label="Name"
                required
                maxLength={120}
                value={values.name}
                onChangeText={(name) => change({ name })}
                help={noteOf("name", initial.name)}
                error={errorOf("name")}
                testID="company-name"
              />
            </View>
            <View ref={(view) => onPlace("slug", view)} collapsable={false}>
              <Field
                label="Short name"
                required
                maxLength={60}
                autoCapitalize="none"
                autoCorrect={false}
                value={values.slug}
                onChangeText={(slug) => change({ slug })}
                help={noteOf("slug", initial.slug) ?? "Small letters, digits and hyphens"}
                error={errorOf("slug")}
                testID="company-slug"
              />
            </View>
            <Field
              label="Industry"
              maxLength={160}
              value={values.industry}
              onChangeText={(industry) => change({ industry })}
              help={noteOf("industry", initial.industry)}
              testID="company-industry"
            />
            <SelectField
              label="Time zone"
              required
              icon={icons.internet}
              value={zoneWords(values.timezone)}
              help={noteOf("timezone", zoneWords(initial.timezone))}
              onPress={() => setSheet("zone")}
            />
            {locked ? (
              <>
                <LockedField
                  label="Currency"
                  value={currencyWords(values.currency)}
                  reason={LOCKED}
                  testID="company-currency-locked"
                />
                <LockedField label="Year starts" value={month} reason={LOCKED} testID="company-year-locked" />
              </>
            ) : (
              <>
                <SelectField
                  label="Currency"
                  required
                  icon={icons.amount}
                  value={currencyWords(values.currency)}
                  help={noteOf("currency", currencyWords(initial.currency))}
                  onPress={() => setSheet("currency")}
                />
                <SelectField
                  label="Year starts"
                  required
                  icon={icons.date}
                  value={month}
                  help={noteOf("fiscalYearStartMonth", fiscalMonthLabel(initial.fiscalYearStartMonth))}
                  onPress={() => setSheet("month")}
                />
              </>
            )}
            <View ref={(view) => onPlace("color", view)} collapsable={false} style={styles.color}>
              <View style={styles.grow}>
                <Field
                  label="Colour"
                  required
                  maxLength={7}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  value={values.color}
                  onChangeText={(next) => change({ color: next })}
                  help={noteOf("color", initial.color) ?? "# and six numbers or letters"}
                  error={colorError}
                  testID="company-color"
                />
              </View>
              {colorError ? null : <View style={[styles.sample, { backgroundColor: values.color }]} />}
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Sheets are windows of their own: the page cannot hide them while the access is checked */}
      <TaskChoiceSheet
        open={sheet === "zone" && w.foreground}
        title="Time zone"
        search="Find a time zone"
        choices={[...new Set([initial.timezone, values.timezone, ...COMPANY_TIMEZONES])].map((id) => ({
          id,
          label: zoneWords(id),
        }))}
        value={[values.timezone]}
        onChange={([timezone]) => change({ timezone })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "currency" && !locked && w.foreground}
        title="Currency"
        intro="It cannot change any more after the first budget or expense."
        choices={CURRENCIES}
        value={[values.currency]}
        onChange={([currency]) => change({ currency })}
        onClose={close}
      />
      <TaskChoiceSheet
        open={sheet === "month" && !locked && w.foreground}
        title="Year starts"
        intro="It cannot change any more after the first budget or expense."
        search="Find a month"
        choices={MONTHS}
        value={[String(values.fiscalYearStartMonth)]}
        onChange={([id]) => change({ fiscalYearStartMonth: Number(id) })}
        onClose={close}
      />
      <ConfirmSheet
        open={removing && w.foreground}
        title="Remove the logo?"
        detail="It goes away for everyone in the company. You can add another one later."
        confirmLabel="Remove logo"
        confirmIcon={icons.remove}
        danger
        busy={actions.busy}
        busyLabel="Removing…"
        error={removeError || undefined}
        onConfirm={() => void removeLogo()}
        onClose={() => setRemoving(false)}
      />
      <ConfirmSheet
        open={!!leaving && w.foreground}
        title="Leave this form?"
        detail="What you typed is not saved yet. It will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep writing"
        onConfirm={() => {
          keptForms.drop(form);
          setLeaving(null);
          leaving?.repeat();
        }}
        onClose={() => setLeaving(null)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.xl },
  form: { gap: space.xl },
  logoRow: {
    minHeight: size.field,
    paddingHorizontal: space.lg,
    paddingVertical: space.xs,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.xl,
  },
  quiet: { ...text.note, color: color.sub },
  color: { flexDirection: "row", alignItems: "center", gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  sample: {
    width: size.touch,
    height: size.touch,
    borderRadius: radius.pill,
    borderWidth: border.line,
    borderColor: color.control,
  },
});
