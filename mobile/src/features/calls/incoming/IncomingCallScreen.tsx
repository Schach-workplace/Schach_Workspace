// M8-T09.2: somebody calls while the app is open. The clock and the word Locked of the drawing belong to the
// locked phone (M10).
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../../ui/Button";
import { CallerCard } from "../../../ui/CallerCard";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { color, space, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { CompanyMark } from "../../look/CompanyMark";
import type { CompanyLook } from "../../look/companyLook";
import { CallPage } from "../parts/CallSurface";
import { firstName } from "../parts/callTime";
import { AnswerButton } from "./AnswerButton";
import type { Invitation } from "./useIncomingCalls";

const MARK = { height: 21, box: 30, karotrip: 60 };

export type IncomingCallScreenProps = {
  call: Invitation;
  look?: CompanyLook; // of the company that is open
  busy: "" | "answer" | "decline";
  error?: string;
  onAnswer: () => void;
  onDecline: () => void;
  onReply?: () => void; // left out without the right to write
  children?: ReactNode; // a question over this screen
};

/** What rings, in one sentence. */
export function ringingWords({ kind, callerName, conversationName }: Invitation) {
  const what = kind === "video" ? "video call" : "voice call";
  return conversationName
    ? `${firstName(callerName)} started a group ${what}`
    : `Incoming ${what}`;
}

export function IncomingCallScreen({ call, look = "schach", busy, error, onAnswer, onDecline, onReply, children }: IncomingCallScreenProps) {
  const { top, bottom } = useSafeAreaInsets();
  const { large } = useTextSize();
  const group = !!call.conversationName;
  const what = call.kind === "video" ? "video call" : "voice call";
  const word = group ? "Join" : "Answer";
  return (
    // The back button of the phone never declines by accident. Only the red button does
    <CallPage onBack={() => undefined}>
      <View
        testID="incoming-call"
        style={[styles.page, { paddingTop: top + space.xxl + space.xxs, paddingBottom: Math.max(bottom + space.xs, space.xxl + space.near) }]}
      >
        {/* With large text the upper part scrolls, the buttons stay in view */}
        <ScrollView style={styles.fill} contentContainerStyle={styles.upper}>
          <View style={[styles.brand, large && styles.largeBrand]}>
            <View style={styles.mark}>
              {look === "schach" ? <CompanyMark look={look} height={MARK.height} /> : <CompanyMark look={look} width={MARK.karotrip} />}
            </View>
            <Text style={styles.brandWord}>Workspace</Text>
          </View>
          <CallerCard
            kind="incoming"
            person={{ id: call.conversationId ?? call.id, name: call.conversationName || call.callerName }}
            state={ringingWords(call)}
            icon={call.kind === "video" ? icons.cameraOn : icons.call}
            group={group}
          />
        </ScrollView>
        <View style={styles.lower}>
          {error ? <Notice kind="red" text={error} /> : null}
          {onReply ? (
            <Button
              kind="onDark"
              icon={icons.message}
              label="Reply with a message"
              onPress={onReply}
              style={styles.reply}
              testID="incoming-reply"
            />
          ) : null}
          <View style={[styles.answers, large && styles.largeAnswers]}>
            <AnswerButton
              icon={icons.leave}
              label="Decline"
              spokenLabel="Decline call"
              busy={busy === "decline"}
              blocked={busy === "answer"}
              onPress={onDecline}
              testID="incoming-decline"
            />
            <AnswerButton
              answer
              icon={call.kind === "video" ? icons.cameraOn : icons.call}
              label={busy === "answer" && !large ? "Connecting…" : word} // with large text the turning circle says it
              spokenLabel={busy === "answer" ? "Connecting" : `${word} ${what}`}
              busy={busy === "answer"}
              blocked={busy === "decline"}
              onPress={onAnswer}
              testID="incoming-answer"
            />
          </View>
        </View>
      </View>
      {children}
    </CallPage>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bar, paddingHorizontal: space.block },
  fill: { flex: 1 },
  upper: { flexGrow: 1, paddingBottom: space.block },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.near,
    marginBottom: space.xxl * 2 + space.xs, // 60 in the design
  },
  largeBrand: { marginBottom: space.md }, // room for the name and the kind of call
  mark: { minWidth: MARK.box, height: MARK.box, alignItems: "center", justifyContent: "center" },
  brandWord: { ...text.rowTitle, color: color.white },
  lower: { gap: space.xxl + space.xxs }, // 30 in the design
  reply: { alignSelf: "center" },
  answers: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: space.md,
    paddingHorizontal: space.block + space.xxs, // 26 in the design
  },
  largeAnswers: { paddingHorizontal: 0 },
});
