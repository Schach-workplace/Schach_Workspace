// M9-T10.4: who has to wait until a host lets them in, and how many people fit. One seat is always the host's.
import { StyleSheet, Text, View } from "react-native";
import { MEETING_CAPACITY_MIN, type LobbyMode } from "../../../../../shared/communication/meetingLobby";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { RadioRow } from "../../../ui/RadioRow";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { Stepper } from "../../../ui/Stepper";
import { color, space, text } from "../../../ui/theme";
import { lobbyModeWords, lobbyWords } from "../meetingWords";
import type { useLobby } from "../useLobby";

export type WhoWaitsSheetProps = {
  lobby: ReturnType<typeof useLobby>;
  onClose: () => void;
};

const MODES: readonly { mode: LobbyMode; detail: string }[] = [
  { mode: "guests", detail: "People of the company join at once" },
  { mode: "everyone", detail: "You let in every person" },
];
const PRESETS = [10, 25, 50, 100];

export function WhoWaitsSheet({ lobby, onClose }: WhoWaitsSheetProps) {
  const settings = lobby.lobby?.lobby;
  // The right ended, or the answer of the server is not there: nothing can be changed
  if (!lobby.host || !settings) return null;
  const close = () => {
    lobby.setSeats(null);
    onClose();
  };
  const saving = lobby.busy === "capacity";
  return (
    <Sheet
      open
      title={lobbyWords.whoWaits}
      onClose={close}
      error={lobby.notice || lobby.decisionNotice || undefined}
      busy={saving}
      actions={
        lobby.seatsTyped ? (
          <Button
            kind="primary"
            icon={icons.check}
            label="Save seats"
            busy={saving}
            onPress={() => void lobby.saveSeats()}
            testID="meeting-save-seats"
          />
        ) : undefined
      }
    >
      {MODES.map(({ mode, detail }) => (
        <RadioRow
          key={mode}
          label={lobbyModeWords[mode]}
          detail={detail}
          selected={settings.lobbyMode === mode}
          onPress={() => {
            if (settings.lobbyMode !== mode && !lobby.busy) void lobby.setMode(mode);
          }}
        />
      ))}
      <SectionTitle title={lobbyWords.seats} />
      <View style={styles.seats}>
        <Stepper
          label="seats"
          value={Number(lobby.seats)}
          min={MEETING_CAPACITY_MIN}
          max={lobby.maxSeats}
          presets={PRESETS.filter((one) => one <= lobby.maxSeats).map((one) => ({
            value: one,
            label: String(one),
            spokenLabel: `${one} seats`,
          }))}
          onChange={(seats) => lobby.setSeats(String(seats))}
        />
        <Text style={styles.note}>{`${settings.seatsTaken} taken. One seat is kept for the host.`}</Text>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  seats: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.wide },
  note: { ...text.note, color: color.sub, textAlign: "center" },
});
