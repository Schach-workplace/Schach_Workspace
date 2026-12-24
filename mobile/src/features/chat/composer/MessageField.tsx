import type { Ref } from "react";
import { StyleSheet, TextInput, View, type TextInputInstance } from "react-native";
import { icons } from "../../../ui/icons";
import { color, radius, size, space, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { COMPOSER_MAX_LENGTH } from "../logic/useComposer";
import { BarButton } from "./BarButton";

type Range = { start: number; end: number };

export type MessageFieldProps = {
  ref?: Ref<TextInputInstance>;
  spokenLabel: string; // "Message Aditi Rao"
  value: string;
  selection?: Range; // only when the app moves the caret
  editable: boolean;
  autoFocus?: boolean;
  onChangeText: (words: string) => void;
  onSelectionChange: (range: Range) => void;
  onFocus: () => void;
  onBlur?: () => void;
  emojiOpen: boolean; // the drawer is open: its button goes back to the keyboard
  onEmoji?: () => void;
  onAttach?: () => void;
  onCamera?: () => void;
};

const LINES = 5; // then the text scrolls inside the field

// The white field with its small buttons. With large text the buttons stand under the words.
export function MessageField({
  ref,
  spokenLabel,
  editable,
  emojiOpen,
  onSelectionChange,
  onEmoji,
  onAttach,
  onCamera,
  ...input
}: MessageFieldProps) {
  const { scale, large } = useTextSize();
  const emoji = onEmoji ? (
    <BarButton
      place="field"
      icon={emojiOpen ? icons.keyboard : icons.emoji}
      label={emojiOpen ? "Show the keyboard" : "Emoji"}
      onPress={onEmoji}
      testID="message-emoji"
    />
  ) : null;
  const others = (
    <>
      {onAttach ? (
        <BarButton place="field" icon={icons.attach} label="Attach" onPress={onAttach} testID="message-attach" />
      ) : null}
      {onCamera ? (
        <BarButton place="field" icon={icons.photo} label="Camera" onPress={onCamera} testID="message-camera" />
      ) : null}
    </>
  );
  return (
    <View style={[styles.field, large && styles.fieldLarge]}>
      {large ? null : emoji}
      <TextInput
        {...input}
        ref={ref}
        multiline
        maxLength={COMPOSER_MAX_LENGTH}
        editable={editable}
        onSelectionChange={({ nativeEvent }) => onSelectionChange(nativeEvent.selection)}
        placeholder="Message"
        placeholderTextColor={color.sub}
        accessibilityLabel={spokenLabel}
        testID="message-input"
        style={[
          styles.input,
          !large && styles.inputBeside,
          (large || !emoji) && styles.inputEdge,
          { maxHeight: LINES * text.body.lineHeight * Math.max(scale, 1) + 2 * space.near },
        ]}
      />
      {large ? (
        <View style={styles.under}>
          {emoji}
          <View style={styles.space} />
          {others}
        </View>
      ) : (
        others
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flex: 1,
    minWidth: 0,
    minHeight: size.composer,
    padding: space.xs,
    flexDirection: "row",
    alignItems: "flex-end",
    borderRadius: radius.composer,
    backgroundColor: color.card,
  },
  fieldLarge: { flexDirection: "column", alignItems: "stretch" },
  input: {
    ...text.body,
    minWidth: 0,
    minHeight: size.touch,
    paddingVertical: space.near,
    paddingHorizontal: 0,
    color: color.ink,
    textAlignVertical: "center",
  },
  inputBeside: { flex: 1 },
  inputEdge: { paddingLeft: space.wide },
  under: { flexDirection: "row" },
  space: { flex: 1 },
});
