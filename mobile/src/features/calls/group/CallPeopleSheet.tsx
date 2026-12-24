// M8-T08.3: everybody of a group call with their state. An ordinary call has no host, so there are no buttons.
import { StyleSheet, View } from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { ListRow } from "../../../ui/ListRow";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { avatar, space } from "../../../ui/theme";
import { STATE_WORD, type AwayPerson, type GroupTile } from "./groupModel";

export type CallPeopleSheetProps = {
  open: boolean;
  onClose: () => void;
  tiles: readonly GroupTile[]; // people in the room are read from here
  away: readonly AwayPerson[]; // everybody else, also those whose tile is gone
  me: string; // my own name, for the letters in my circle
};

const upper = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function hereWords({ person, speaking, state }: GroupTile) {
  const microphone = person.micOff ? "mic off" : speaking ? "speaking" : "mic on";
  const words = [STATE_WORD[state], microphone, person.hasVideo ? "camera on" : "camera off"];
  return upper(words.filter(Boolean).join(", "));
}

export function CallPeopleSheet({ open, onClose, tiles, away, me }: CallPeopleSheetProps) {
  const awayIds = new Set(away.map(({ userId }) => userId));
  const here = tiles.filter(({ person, userId }) => person.source === "camera" && !awayIds.has(userId));
  return (
    <Sheet open={open} title="People" onClose={onClose}>
      <SectionTitle title={`In the call, ${here.length}`} />
      {here.map((tile, index) => {
        const name = tile.person.local ? "You" : tile.person.name;
        return (
          <ListRow
            key={tile.key}
            first={index === 0}
            title={name}
            lead={<Avatar person={{ id: tile.userId, name: tile.person.local ? me : name }} size={avatar.bar} decorative />}
            second={hereWords(tile)}
            testID={`call-person-${tile.userId || tile.person.identity}`}
          />
        );
      })}
      {away.length > 0 ? (
        <View style={styles.group}>
          <SectionTitle title={`Not in the call, ${away.length}`} />
          {away.map(({ userId, name, state }, index) => (
            <ListRow
              key={userId}
              first={index === 0}
              title={name}
              lead={<Avatar person={{ id: userId, name }} size={avatar.bar} decorative />}
              second={upper(STATE_WORD[state])}
              testID={`call-person-${userId}`}
            />
          ))}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({ group: { paddingTop: space.sm } });
