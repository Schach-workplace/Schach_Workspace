// M9-T11.3: Who presents? My screen, or a host asks somebody else. The app says what the others see before it starts.
// Presenting a file is not here: the server has no such function (D-MEET-03).
import { StyleSheet, View } from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Notice } from "../../../ui/Notice";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { avatar, space } from "../../../ui/theme";
import type { PersonRow } from "./meetingPeople";

export const EVERYTHING_IS_SEEN = "Everybody sees your whole phone screen, also messages that come in.";

export type WhoPresentsSheetProps = {
  open: boolean;
  onClose: () => void;
  onMyScreen: () => void;
  /** The people who can be asked. Empty for everybody who is not a host, and on a server that cannot ask. */
  people: readonly PersonRow[];
  onAsk: (row: PersonRow) => void;
  /** The ID of the person who is being asked now. */
  asking: string;
  error?: string;
};

export function WhoPresentsSheet({ open, onClose, onMyScreen, people, onAsk, asking, error }: WhoPresentsSheetProps) {
  return (
    <Sheet open={open} title="Who presents?" onClose={onClose} error={error}>
      <View style={styles.mine}>
        <Notice icon={icons.info} text={EVERYTHING_IS_SEEN} />
        <Button kind="dark" icon={icons.myScreen} label="My screen" onPress={onMyScreen} testID="present-my-screen" />
      </View>
      {people.length ? (
        <>
          <SectionTitle tight title="Or ask someone else" />
          {people.map((row, index) => (
            <ListRow
              key={row.key}
              first={index === 0}
              title={row.name}
              lead={<Avatar person={{ id: row.id, name: row.name }} size={avatar.bar} decorative />}
              end={
                <Button
                  label="Ask"
                  spokenLabel={`Ask ${row.name} to present`}
                  busy={asking === row.id}
                  onPress={() => onAsk(row)}
                  testID="present-ask"
                />
              }
            />
          ))}
        </>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  mine: { paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.lg, gap: space.md },
});
