import { Share, StyleSheet, Text, View } from "react-native";
import { Button } from "../../../ui/Button";
import { copyText } from "../../../ui/copyText";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";

export type LinkOnceSheetProps = {
  url: string; // "" closes the sheet
  name: string; // the person who gets the link
  onClose: () => void;
};

/** The server gives the link of an invitation only once, and the app keeps it nowhere. */
export function LinkOnceSheet({ url, name, onClose }: LinkOnceSheetProps) {
  const say = useMessage();
  return (
    <Sheet
      open={!!url}
      title={`Link for ${name}`}
      onClose={onClose}
      actions={
        <>
          <Button label="Copy link" icon={icons.copy} onPress={() => void copyText(url, "Link", say)} />
          <Button
            label="Share link"
            kind="primary"
            icon={icons.share}
            testID="link-share"
            onPress={() => {
              Share.share({ message: url }).catch(() =>
                say({ kind: "failed", title: "Link not shared", detail: "Copy the link instead." }),
              );
            }}
          />
        </>
      }
    >
      <View style={styles.all}>
        <Notice text={`You see this link only once. Give it to ${name} yourself.`} />
        <Text selectable style={styles.link}>
          {url}
        </Text>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  all: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.lg },
  link: { ...text.body, color: color.ink },
});
