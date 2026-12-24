import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { RadioRow } from "../../ui/RadioRow";
import { ScreenState } from "../../ui/ScreenState";
import { SearchField } from "../../ui/SearchField";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { useTaskTemplates } from "./useTaskTemplates";

export type TemplateSheetProps = {
  open: boolean;
  used: string; // the id of the template in the form
  hasText: boolean; // something in the form would be replaced: ask first
  onUse: (id: string) => Promise<void>; // "" for no template. Throws when the template did not load
  onClose: () => void;
  onManage?: () => void; // the page where templates are made and changed
};

const SEARCH_FROM = 9;

export function TemplateSheet({ open, used, hasText, onUse, onClose, onManage }: TemplateSheetProps) {
  const { templates, failed, retry } = useTaskTemplates("task", open);
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState<string | null>(null); // the choice that waits for "Replace"
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const close = () => {
    setQuery("");
    setAsked(null);
    setError("");
    onClose();
  };
  const fillWith = async (id: string) => {
    setAsked(null);
    setBusy(true);
    setError("");
    try {
      await onUse(id);
      close();
    } catch {
      setError("The template did not load. Choose it again.");
    } finally {
      setBusy(false);
    }
  };
  const choose = (id: string) => {
    if (busy) return;
    if (id === used) close();
    else if (hasText) setAsked(id);
    else void fillWith(id);
  };

  const wanted = query.trim().toLowerCase();
  const found = templates?.filter(({ name }) => name.toLowerCase().includes(wanted)) ?? [];

  return (
    <Sheet open={open} title="Start from a template" onClose={close} busy={busy} error={error}>
      {templates?.length ? (
        <>
          <Text style={styles.note}>Fills the title, checklist, effort and tags. You can change everything.</Text>
          {templates.length >= SEARCH_FROM ? (
            <View style={styles.search}>
              <SearchField label="Find a template" value={query} onChange={setQuery} />
            </View>
          ) : null}
          <View accessibilityRole="radiogroup">
            {wanted ? null : <RadioRow label="No template" selected={!used} onPress={() => choose("")} />}
            {found.map(({ id, name }) => (
              <RadioRow key={id} label={name} selected={used === id} onPress={() => choose(id)} />
            ))}
          </View>
          <View accessibilityLiveRegion="polite" collapsable={false}>
            {wanted && !found.length ? (
              <Text style={[styles.note, styles.nothing]}>No template found. Try a shorter word.</Text>
            ) : null}
            {busy ? <Text style={[styles.note, styles.nothing]}>Filling the form…</Text> : null}
          </View>
        </>
      ) : failed ? (
        <ScreenState
          icon={icons.missing}
          title="The templates did not load"
          detail="Check your connection. You can also fill the form yourself."
          action={{ label: "Try again", icon: icons.retry, onPress: retry }}
        />
      ) : templates ? (
        <ScreenState icon={icons.template} title="No templates yet" detail="Close this and fill the form yourself." />
      ) : (
        <Loading label="Loading the templates" />
      )}
      {onManage && templates ? (
        <MenuRow
          icon={icons.edit}
          label="Make or change templates"
          detail="What you typed stays in the form"
          testID="task-template-manage"
          onPress={() => {
            close();
            retry(); // the list is read again after that page
            onManage();
          }}
        />
      ) : null}
      {/* Inside the sheet: an iPhone does not open a second window beside an open one */}
      <ConfirmSheet
        open={asked !== null}
        title={asked ? "Replace what is in the form?" : "Empty the form?"}
        detail={
          asked
            ? "The template replaces the title, the outcome, the checklist, the tags and the effort."
            : "The form starts again without a template."
        }
        confirmLabel={asked ? "Replace" : "Empty the form"}
        confirmIcon={icons.template}
        onConfirm={() => {
          if (asked !== null) void fillWith(asked);
        }}
        onClose={() => setAsked(null)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.wide },
  nothing: { paddingTop: space.wide },
  search: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
