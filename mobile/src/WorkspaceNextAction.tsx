import { router } from "expo-router";
import { StyleSheet } from "react-native";
import { Action } from "./ConnectUI";
import { Text, Box } from "./GluestackUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";

export default function WorkspaceNextAction({ company, task, claim, review, detail }: {
  company: string;
  task?: { id: string; title: string };
  claim?: { id: string; title: string };
  review: boolean;
  detail: string;
}) {
  const record = task ?? claim;
  if (!record) return null;
  return (
    <Box style={s.panel}>
      <Box style={s.line}>
        <Box style={s.mark} />
        <Text style={s.kicker}>{claim ? "Submitted expense" : review ? "Your review" : "Next task"}</Text>
      </Box>
      <Text accessibilityRole="header" style={s.title}>{record.title}</Text>
      <Text style={s.detail}>{detail}</Text>
      <Action title={claim ? "Open expense" : review ? "Review task" : "Open task"}
        variant="primary" style={s.open} onPress={() => router.push({
          pathname: claim ? "/expense/[id]" : "/task/[id]",
          params: { id: record.id, company },
        })} />
    </Box>
  );
}
const s = StyleSheet.create({
  panel: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1,
    borderRadius: metrics.panelRadius, padding: space.lg, gap: space.sm },
  line: { flexDirection: "row", alignItems: "center", gap: space.sm },
  mark: { width: 18, height: 4, borderRadius: 2, backgroundColor: colors.brand },
  kicker: { color: colors.accent, fontSize: typeScale.support, fontWeight: "700" },
  title: { color: colors.text, fontSize: typeScale.title, lineHeight: leading.title, fontWeight: "700" },
  detail: { color: colors.secondary, fontSize: typeScale.support, lineHeight: leading.support },
  open: { marginTop: space.sm },
});
