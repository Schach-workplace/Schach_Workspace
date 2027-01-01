// M11-T08.2: Company settings. The facts of the company for everyone, and what the leaders can do with it.
// Change and Add company open the form at /company/edit.
import { router } from "expo-router";
import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { companyLogoPath, fiscalMonthLabel } from "../../../../shared/companySettings";
import { client } from "../../client";
import { canAdmin } from "../../taskCollaboration";
import { Button } from "../../ui/Button";
import { FactRow } from "../../ui/FactRow";
import { IconBox } from "../../ui/IconBox";
import { icons, type IconName } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { useMessage } from "../../ui/Message";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { border, color, size, space } from "../../ui/theme";
import { hasMoneyRights } from "../expenses/expenseRules";
import { useInboxState } from "../inbox/useInbox";
import { notSentMessage } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { SwitchCompanySheet } from "../shell/SwitchCompanySheet";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { companyFields, runWords, useCompany } from "./useCompany";

const CURRENCIES: Readonly<Record<string, string>> = {
  INR: "Indian rupee, ₹",
  USD: "US dollar, $",
  EUR: "Euro, €",
  GBP: "British pound, £",
  AED: "UAE dirham, AED",
  SGD: "Singapore dollar, S$",
  AUD: "Australian dollar, A$",
  CAD: "Canadian dollar, C$",
};
const PLACES: Readonly<Record<string, string>> = {
  "Asia/Kolkata": "India",
  "Europe/London": "United Kingdom",
  "America/New_York": "US East",
  "America/Los_Angeles": "US West",
  "Asia/Dubai": "United Arab Emirates",
  "Asia/Singapore": "Singapore",
  "Australia/Sydney": "Australia",
};
const own = (table: Readonly<Record<string, string>>, key: string) => (Object.hasOwn(table, key) ? table[key] : "");
/** "Indian rupee, ₹" */
export const currencyWords = (code: string) => own(CURRENCIES, code) || code;
/** "India, Asia/Kolkata" */
export const zoneWords = (zone: string) => [own(PLACES, zone), zone].filter(Boolean).join(", ");

/** These see everybody. The others get only a part of the people, so their number would be too low. */
const SEES_EVERYBODY = ["founder", "ceo", "admin", "viewer"];

type Fact = { icon: IconName; label: string; value: string };

export function CompanySettingsScreen() {
  const w = useWorkspace();
  const { company, work } = w;
  const name = w.session?.companies.find(({ id }) => id === company)?.name;
  return (
    <PageFrame
      page="/company-settings"
      title="Company settings"
      subtitle={work?.company.name ?? name}
      onRefresh={() => void w.refresh().catch(() => undefined)} // the strip says when there is no connection
      testID="company-settings"
    >
      {/* Until the access is checked, the frame says so */}
      {work ? <Settings /> : null}
    </PageFrame>
  );
}

function Settings() {
  const w = useWorkspace();
  const say = useMessage();
  const actions = useCompany(w);
  const [switching, setSwitching] = useState(false);
  const work = w.work!;
  const { me } = work;
  const params = { company: w.company };
  const companies = w.session?.companies ?? [];
  const values = companyFields(work.company, companies.find(({ id }) => id === w.company)?.name);
  const leads = canAdmin(work);
  const approves = hasMoneyRights(me.role) || (me.role === "head" && !!me.departmentId);

  const facts: Fact[] = [
    { icon: "place", label: "Name", value: values.name },
    { icon: "tag", label: "Short name", value: values.slug },
    { icon: "factory", label: "Industry", value: values.industry },
    { icon: "time", label: "Time zone", value: zoneWords(values.timezone) },
    { icon: "amount", label: "Currency", value: currencyWords(values.currency) },
    { icon: "date", label: "Year starts", value: fiscalMonthLabel(values.fiscalYearStartMonth) },
    {
      icon: "people",
      label: "People",
      value: SEES_EVERYBODY.includes(me.role) ? `${work.people.filter(({ active }) => active).length} active` : "",
    },
  ];

  async function runNow() {
    const outcome = await actions.runNow();
    if (outcome.state === "done")
      say({ kind: "done", title: "Repeating tasks and reminders checked", detail: runWords(outcome.value) });
    if (outcome.state === "failed")
      say(notSentMessage(outcome.error, { title: "Repeating tasks were not checked", tryAgain: () => void runNow() }));
  }

  return (
    <>
      <CompanyLogo logoId={work.company.logoId} name={values.name} />
      <SectionTitle
        title="Company details"
        end={
          leads ? (
            <TextButton
              label="Change"
              spokenLabel="Change company details"
              onPress={() => router.push({ pathname: "/company/edit", params })}
              testID="company-change"
            />
          ) : undefined
        }
      />
      <View style={styles.facts}>
        {facts.map(({ icon, label, value }) =>
          value ? <FactRow key={label} check icon={icons[icon]} label={label} value={value} /> : null,
        )}
      </View>
      {leads || approves ? (
        <>
          <SectionTitle title="Manage" />
          <View style={styles.facts}>
            {leads ? (
              <ListRow
                title="People"
                second="Roles and access"
                lead={<IconBox icon={icons.people} />}
                onPress={() => router.push({ pathname: "/people", params })}
                testID="company-people"
              />
            ) : null}
            {approves ? <ExpensesRow /> : null}
            {leads ? (
              <>
                <ListRow
                  title="Chat and recording rules"
                  second="How long content stays, guests, recordings"
                  lead={<IconBox icon={icons.chat} />}
                  onPress={() => router.push({ pathname: "/company/chat-rules", params })}
                  testID="company-chat-rules"
                />
                <ListRow
                  title="Reported content"
                  second="Messages, people and AI answers that somebody reported"
                  lead={<IconBox icon={icons.notAllowed} />}
                  onPress={() => router.push({ pathname: "/company/reported", params })}
                  testID="company-reported"
                />
                <ListRow
                  title="Repeating tasks and reminders"
                  second={actions.busy ? "Checking what is due…" : "They run by themselves. You can also start them."}
                  trail="Run now"
                  spokenLabel="Repeating tasks and reminders, Run now"
                  lead={<IconBox icon={icons.repeat} />}
                  onPress={() => void runNow()}
                  testID="company-run-now"
                />
              </>
            ) : null}
          </View>
        </>
      ) : null}
      <View style={styles.end}>
        {companies.length > 1 ? (
          <Button
            label="Switch company"
            icon={icons.switchCompany}
            onPress={() => setSwitching(true)}
            style={styles.middle}
            testID="company-switch"
          />
        ) : null}
        {w.session?.user.isPlatformAdmin ? (
          <Button
            label="Add company"
            icon={icons.add}
            onPress={() => router.push({ pathname: "/company/edit", params: { ...params, new: "1" } })}
            style={styles.middle}
            testID="company-add"
          />
        ) : null}
      </View>
      {/* A window of its own: the page cannot hide it while the access is checked */}
      <SwitchCompanySheet open={switching && w.foreground} onClose={() => setSwitching(false)} />
    </>
  );
}

/** The same items as in the Inbox, so both always say the same number. The Inbox is the list where they are decided. */
function ExpensesRow() {
  const { company } = useWorkspace();
  const { data, failed, refused, at } = useInboxState(false);
  const waiting = data.items?.filter(
    ({ kind, state = "open", canDecide, snoozedUntil }) =>
      kind === "expense_review" && state === "open" && canDecide && !(Date.parse(snoozedUntil ?? "") > at),
  ).length;
  const words =
    waiting === undefined
      ? failed.has("items") || refused.size
        ? "The number did not load"
        : "Loading…"
      : waiting === 0
        ? "Nothing is waiting"
        : waiting === 1
          ? "1 is waiting for you"
          : `${waiting} are waiting for you`;
  return (
    <ListRow
      title="Expenses to approve"
      second={words}
      lead={<IconBox icon={icons.finance} />}
      onPress={() => router.push({ pathname: "/(tabs)/inbox", params: { company } })}
      testID="company-expenses"
    />
  );
}

/** Without a logo, or when it does not load, there is no empty box: the name stands in the top bar. */
export function CompanyLogo({ logoId, name }: { logoId?: string; name: string }) {
  const { company } = useWorkspace();
  const [broken, setBroken] = useState("");
  if (!logoId || logoId === broken || !client.token) return null;
  return (
    <View style={styles.logoLine}>
      <Image
        source={{
          uri: client.endpoint + "/api" + companyLogoPath(company, logoId),
          headers: { Authorization: "Bearer " + client.token },
          cache: "reload",
        }}
        resizeMode="contain"
        accessible
        accessibilityLabel={`Logo of ${name}`}
        accessibilityIgnoresInvertColors
        onError={() => setBroken(logoId)}
        style={styles.logo}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  facts: { borderTopWidth: border.line, borderTopColor: color.line },
  end: {
    paddingTop: space.xl + space.xxs, // 22 in the design
    paddingBottom: space.block + space.xxs, // 26 in the design
    paddingHorizontal: space.lg,
    gap: space.near,
  },
  middle: { alignSelf: "center" },
  logoLine: {
    padding: space.lg,
    alignItems: "center",
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  logo: { width: size.tile, height: size.tile },
});
