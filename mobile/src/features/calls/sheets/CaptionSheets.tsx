// No drawing: follows MeetingTools
// M8-T11.5: turning captions on, the notice for the others, and how captions look. Everybody in the call is captioned
// (owner, 2 Jan 2027). A server that asks each person still gets the question.
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  CAPTION_CONTRASTS,
  CAPTION_CONTRAST_LABELS,
  CAPTION_SIZES,
  CAPTION_SIZE_LABELS,
  captionBanner,
  captionDisplay,
  captionLanguageName,
  captionTerms,
  captionsNeedConsent,
  captionsToTell,
  type CaptionSessionView,
} from "../../../../../shared/communication/callCaptions";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { MenuRow } from "../../../ui/MenuRow";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { RadioRow } from "../../../ui/RadioRow";
import { SectionTitle } from "../../../ui/SectionTitle";
import { SelectField } from "../../../ui/SelectField";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useCaptionDisplay, type CallCaptions } from "./useCallCaptions";

const RETENTION_DAYS = 90;

/** Captions run, or this person may turn them on: the tile Captions is there. */
export const captionsOffered = ({ session, status }: Pick<CallCaptions, "session" | "status">): boolean =>
  !!session || (!!status?.canStart && status.available);

export type CaptionSheetsProps = {
  captions: CallCaptions;
  /** The tile Captions was tapped. */
  open: boolean;
  onClose: () => void;
  /** The question was closed without an answer. What waited for it can show now. */
  onLater?: (sessionId: string) => void;
};

/** wait: another notice is open. Two sheets at once do not work on an iPhone. */
export function CaptionSheets({ captions, open, onClose, onLater, wait = false }: CaptionSheetsProps & { wait?: boolean }) {
  // Closing the question is no answer: nothing is captioned, and the settings still offer it
  const [closed, setClosed] = useState("");
  const me = useWorkspace().session?.user.id ?? "";
  const { session } = captions;
  if (!session) return captionsOffered(captions) ? <TurnOn captions={captions} open={open} onClose={onClose} /> : null;
  const asks = captionsNeedConsent(session) && closed !== session.id;
  const tells = captionsToTell(session, me) && closed !== session.id;
  return (
    <>
      <Question captions={captions} open={asks} onClose={() => { setClosed(session.id); onLater?.(session.id); }} />
      <Told session={session} open={tells && !wait} onClose={() => { setClosed(session.id); onLater?.(session.id); }} />
      <Settings captions={captions} open={open && !asks && !tells} onClose={onClose} />
    </>
  );
}

function Terms({ days, everyone }: { days: number; everyone?: boolean }) {
  return captionTerms(days, everyone).map((term) => (
    <Text key={term} style={styles.words}>
      {term}
    </Text>
  ));
}

function TurnOn({ captions, open, onClose }: CaptionSheetsProps) {
  const { status, busy, error, start } = captions;
  const [language, setLanguage] = useState("");
  const [choosing, setChoosing] = useState(false);
  const languages = useMemo(
    () => [
      { code: "", name: captionLanguageName("") },
      ...(status?.languages ?? [])
        .map((code) => ({ code, name: captionLanguageName(code) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ],
    [status?.languages],
  );
  if (choosing)
    return (
      <Sheet open={open} title="Spoken language" onClose={() => setChoosing(false)}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Spoken language">
          {languages.map(({ code, name }) => (
            <RadioRow
              key={code || "auto"}
              label={name}
              selected={code === language}
              onPress={() => {
                setLanguage(code);
                setChoosing(false);
              }}
            />
          ))}
        </View>
      </Sheet>
    );
  return (
    <Sheet
      open={open}
      title="Turn on captions?"
      onClose={onClose}
      error={error}
      busy={busy}
      actions={
        <>
          <Button label="Not now" onPress={onClose} />
          <Button
            kind="primary" label={status?.everyone ? "Turn on" : "Agree and turn on"} busy={busy} busyLabel="Turning on…" testID="captions-start"
            onPress={() => void start(language).then((done) => done && onClose())}
          />
        </>
      }
    >
      <View style={styles.content}>
        <SelectField label="Spoken language" icon={icons.internet} value={captionLanguageName(language)} onPress={() => setChoosing(true)} />
        <Terms days={RETENTION_DAYS} everyone={status?.everyone} />
        <Text style={styles.words}>
          {status?.everyone ? "Everyone in the call is told. Only the host can turn captions off." : "You agree for yourself. Everyone else is asked."}
        </Text>
      </View>
    </Sheet>
  );
}

/** A notice, not a question: captions run already. Each person reads it once in a call. */
function Told({ session, open, onClose }: { session: CaptionSessionView; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} title="Captions are on" onClose={onClose} actions={<Button label="OK" onPress={onClose} testID="captions-told" />}>
      <View style={styles.content}>
        <Terms days={session.retentionDays} everyone />
      </View>
    </Sheet>
  );
}

function Question({ captions, open, onClose }: CaptionSheetsProps) {
  const { session, busy, error, decide } = captions;
  return (
    <Sheet
      open={open}
      title="Caption what you say?"
      onClose={onClose}
      error={error}
      busy={busy}
      actions={
        // The same look for both answers
        <>
          <Button label="Do not caption me" onPress={() => void decide("declined")} testID="captions-decline" />
          <Button label="Agree" onPress={() => void decide("granted")} testID="captions-agree" />
        </>
      }
    >
      <View style={styles.content}>
        <Terms days={session?.retentionDays ?? RETENTION_DAYS} />
      </View>
    </Sheet>
  );
}

function Settings({ captions, open, onClose }: CaptionSheetsProps) {
  const { session, busy, error, decide, stop } = captions;
  const display = useCaptionDisplay();
  if (!session) return null;
  return (
    <Sheet open={open} title="Captions" onClose={onClose} error={error} busy={busy}>
      <View style={styles.content}>
        <Notice text={captionBanner(session)} />
        {session.gaps > 0 ? <Notice text="Some words could not be captioned." /> : null}
      </View>
      <OnOff icon={icons.captions} label="Show captions" value={display.shown} onChange={(shown) => captionDisplay.set({ shown })} />
      <OnOff
        icon={icons.sound} label="Read aloud" detail="Your screen reader says every new line"
        value={display.announce} onChange={(announce) => captionDisplay.set({ announce })}
      />
      <SectionTitle title="Text size" />
      <View accessibilityRole="radiogroup" accessibilityLabel="Text size">
        {CAPTION_SIZES.map((value) => (
          <RadioRow
            key={value} label={CAPTION_SIZE_LABELS[value]} selected={display.size === value}
            onPress={() => captionDisplay.set({ size: value })}
          />
        ))}
      </View>
      <SectionTitle title="Colours" />
      <View accessibilityRole="radiogroup" accessibilityLabel="Colours">
        {CAPTION_CONTRASTS.map((value) => (
          <RadioRow
            key={value} label={CAPTION_CONTRAST_LABELS[value]} selected={display.contrast === value}
            onPress={() => captionDisplay.set({ contrast: value })}
          />
        ))}
      </View>
      {session.everyone ? null : session.myConsent === "granted" ? (
        <MenuRow icon={icons.micOff} label="Stop captioning me" onPress={() => void decide("declined")} testID="captions-withdraw" />
      ) : (
        <MenuRow
          icon={icons.micOn} label="Caption me" detail="You agree that what you say becomes text"
          onPress={() => void decide("granted")} testID="captions-join"
        />
      )}
      {session.canStop ? (
        <MenuRow
          icon={icons.stop} label="Turn off captions for all" danger testID="captions-stop"
          onPress={() => void stop().then((done) => done && onClose())}
        />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  words: { ...text.longText, color: color.ink },
});
