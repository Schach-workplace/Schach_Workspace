// M2-T07.2 and .3: change the company. One tap switches; a question comes first only during a call or
// with an unsaved form. Then Home opens and the message says where the person is.
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { Session } from "../../client";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { useMessage } from "../../ui/Message";
import { Sheet } from "../../ui/Sheet";
import { color, keepsSize, size, space, stroke, text } from "../../ui/theme";
import { CompanyMark } from "../look/CompanyMark";
import { ownLook } from "../look/companyLook";
import { keptForms } from "./keepForm";
import { tabHref } from "./tabs";
import { useWorkspace } from "./WorkspaceProvider";

type Company = Session["companies"][number];

export type SwitchCompanySheetProps = {
  open: boolean;
  onClose: () => void;
};

/** All signs have one width, so that the names stand in one line. */
const SIGN = { width: 76, helmet: 36, karotrip: 64 } as const;

// The choice that waits until the new company is open. It is kept outside the sheet, because the
// page with the sheet goes away with the old company.
let chosen: { from: string; to: Company } | null = null;
const remember = (from: string, to: Company) => { chosen = { from, to }; };

export function SwitchCompanySheet({ open, onClose }: SwitchCompanySheetProps) {
  const { session, company, call, switchCompany } = useWorkspace();
  const [question, setQuestion] = useState<{ to: Company; detail: string } | null>(null);
  if (!open && question) setQuestion(null);
  const companies = session?.companies ?? [];

  const go = (to: Company) => {
    remember(company, to);
    setQuestion(null);
    onClose();
    // Home first: the pages of the old company must not open again in the new one
    router.dismissTo(tabHref("home"));
    switchCompany(to.id);
  };
  const choose = (to: Company) => {
    if (to.id === company) onClose();
    else if (call || keptForms.unsaved) setQuestion({ to, detail: whatIsLost(!!call, keptForms.unsaved) });
    else go(to);
  };

  return (
    <Sheet open={open} title="Switch company" onClose={onClose}>
      {companies.map((one) => {
        const here = one.id === company;
        const second = here ? "You are here now" : one.industry?.trim();
        return (
          <ListRow
            key={one.id}
            title={one.name}
            lead={<CompanySign company={one} />}
            second={second}
            trail={here ? <OpenMark /> : undefined}
            spokenLabel={[one.name, second].filter(Boolean).join(". ")}
            onPress={() => choose(one)}
          />
        );
      })}
      <Text style={styles.note}>Switching clears unsaved forms in the current company.</Text>
      {/* Inside the sheet: an iPhone does not open a second window beside an open one */}
      <ConfirmSheet
        open={!!question}
        title={question ? `Switch to ${question.to.name}?` : ""}
        detail={question?.detail}
        confirmLabel="Switch company"
        confirmIcon={icons.switchCompany}
        onConfirm={() => {
          if (question) go(question.to);
        }}
        onClose={() => setQuestion(null)}
      />
    </Sheet>
  );
}

function whatIsLost(call: boolean, form: boolean): string {
  if (call && form) return "Switching ends your current call and clears unsaved forms.";
  return call ? "Switching ends your current call." : "Switching clears unsaved forms in the current company.";
}

/** The mark of the company, on charcoal as everywhere. A company without a look of its own has its first letter. */
function CompanySign({ company }: { company: Company }) {
  const look = ownLook(company);
  if (!look) return <FirstLetter name={company.name} />;
  return (
    <View style={[styles.box, styles.sign]} testID={`company-sign-${look}`}>
      {look === "schach" ? <CompanyMark look={look} height={SIGN.helmet} /> : <CompanyMark look={look} width={SIGN.karotrip} />}
    </View>
  );
}

function FirstLetter({ name }: { name: string }) {
  return (
    <View style={styles.box}>
      <Text style={styles.letter}>{[...name.trim()][0]?.toLocaleUpperCase() ?? ""}</Text>
    </View>
  );
}

function OpenMark() {
  const Check = icons.check;
  return (
    <View style={styles.open}>
      <Check size={size.icon} color={color.ink} strokeWidth={stroke.tick} style={keepsSize} />
      <Text style={styles.openWord}>Open</Text>
    </View>
  );
}

/**
 * Says "Company switched" after a choice in the sheet. The app layout shows it once, inside the
 * message provider: a message of the old company would not show in the new one, so this waits until
 * the server has confirmed the new company.
 */
export function CompanySwitched() {
  const { company, foreground } = useWorkspace();
  const say = useMessage();
  useEffect(() => {
    if (!chosen || company === chosen.from) return;
    const { to } = chosen;
    if (company === to.id && !foreground) return;
    chosen = null;
    if (company === to.id) say({ kind: "done", title: "Company switched", detail: `You are in ${to.name}.` });
  }, [company, foreground, say]);
  return null;
}

const styles = StyleSheet.create({
  box: {
    minWidth: size.iconBox,
    minHeight: size.iconBox,
    borderRadius: size.iconBox / 4,
    backgroundColor: color.soft,
    alignItems: "center",
    justifyContent: "center",
  },
  sign: { width: SIGN.width, height: size.iconBox + space.xs, backgroundColor: color.bar },
  letter: { ...text.screenTitle, color: color.ink },
  open: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.snug },
  openWord: { ...text.label, color: color.ink },
  note: { ...text.note, color: color.sub, paddingTop: space.wide, paddingHorizontal: space.lg },
});
