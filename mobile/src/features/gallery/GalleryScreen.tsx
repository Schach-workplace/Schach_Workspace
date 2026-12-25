import { useState, type ComponentType } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Button } from "../../ui/Button";
import { FilterChip } from "../../ui/FilterChip";
import { MessageProvider } from "../../ui/Message";
import { Screen } from "../../ui/Screen";
import { icons } from "../../ui/icons";
import { color, space, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";
import { ChatPartsGallery } from "../chat/parts/ChatPartsGallery";
import { BarsGroup } from "./BarsGroup";
import { ButtonsGroup } from "./ButtonsGroup";
import { CallScreensGroup } from "./CallScreensGroup";
import { CallsGroup } from "./CallsGroup";
import { ColoursGroup } from "./ColoursGroup";
import { FieldsGroup } from "./FieldsGroup";
import { IconsGroup } from "./IconsGroup";
import { MessagesGroup } from "./MessagesGroup";
import { PartsGroup } from "./PartsGroup";
import { RowsGroup } from "./RowsGroup";

type Group = { id: string; name: string; Content: ComponentType };

// The first one follows docs/mobile-design/screens/Parts.html. mobile/.maestro/ui/gallery.yaml has the same ids
const FIRST: Group = { id: "parts", name: "Parts", Content: PartsGroup };
const GROUPS: readonly Group[] = [
  FIRST,
  { id: "buttons", name: "Buttons", Content: ButtonsGroup },
  { id: "fields", name: "Fields", Content: FieldsGroup },
  { id: "rows", name: "Rows", Content: RowsGroup },
  { id: "messages", name: "Messages", Content: MessagesGroup },
  { id: "bars", name: "Bars and pages", Content: BarsGroup },
  { id: "calls", name: "Calls", Content: CallsGroup },
  { id: "call-screens", name: "Call pages", Content: CallScreensGroup },
  { id: "chat", name: "Chat", Content: ChatPartsGallery },
  { id: "colours", name: "Colours", Content: ColoursGroup },
  { id: "icons", name: "Icons", Content: IconsGroup },
];

export type GalleryScreenProps = {
  first?: string; // id of the group that opens first
  onBack: () => void;
};

// Every shared part in every state, so that a difference to the design is seen early. Never in a release:
// only mobile/src/app/ui-gallery.tsx opens it, and only in a development build.
export function GalleryScreen({ first, onBack }: GalleryScreenProps) {
  const [chosen, setChosen] = useState(first);
  const { width } = useWindowDimensions();
  const { scale } = useTextSize();
  const at = Math.max(
    GROUPS.findIndex((group) => group.id === chosen),
    0,
  );
  const { id, name, Content } = GROUPS[at] ?? FIRST;
  const next = GROUPS[at + 1] ?? FIRST;
  return (
    <View style={styles.all}>
      <MessageProvider>
        {/* The key starts every group at its top */}
        <Screen
          key={id}
          title="Shared parts"
          topBar={{ onBack }}
          contentStyle={styles.content}
          testID={`gallery-group-${id}`}
        >
          <Text testID="gallery-size" style={styles.size}>
            {`Text size ${Math.round(scale * 100)}%, ${Math.round(width)} wide`}
          </Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="Group" style={styles.groups}>
            {GROUPS.map((group) => (
              <FilterChip
                key={group.id}
                label={group.name}
                on={group.id === id}
                choice="one"
                onPress={() => setChosen(group.id)}
                testID={`gallery-choose-${group.id}`}
              />
            ))}
          </View>
          <Content />
          <View style={styles.end}>
            <Text testID={`gallery-end-${id}`} style={styles.endWords}>
              {`End of ${name}`}
            </Text>
            <Button
              label={next.name}
              spokenLabel={`Next group: ${next.name}`}
              icon={icons.next}
              iconAfter
              onPress={() => setChosen(next.id)}
              testID="gallery-next"
            />
          </View>
        </Screen>
      </MessageProvider>
    </View>
  );
}

const styles = StyleSheet.create({
  all: { flex: 1 },
  content: { flexGrow: 1, backgroundColor: color.card, paddingVertical: space.lg },
  size: { ...text.meta, color: color.sub, paddingHorizontal: space.lg },
  groups: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md },
  end: { alignItems: "flex-start", gap: space.md, paddingHorizontal: space.lg, paddingTop: space.xxl },
  endWords: { ...text.meta, color: color.sub },
});
