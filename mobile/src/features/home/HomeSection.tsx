import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { color, space, text } from "../../ui/theme";
import { HomeTitle, type HomeTitleProps } from "./HomeTitle";
import type { HomeList } from "./useHomeLists";

export type HomeSectionProps<T> = HomeTitleProps & {
  list: HomeList<T>;
  /** Each says it for this part only: the other parts of Home stay as they are. */
  words: { loading: string; failed: string; offline: string; empty: string };
  isEmpty: (data: T) => boolean;
  children: (data: T) => ReactNode;
};

// One part of Home: its title, its link, and its own loading, failure and "nothing here" (G-HOME-C10).
export function HomeSection<T>({ title, link, list, words, isEmpty, children }: HomeSectionProps<T>) {
  return (
    <View>
      <HomeTitle title={title} link={link} />
      {list.state === "loading" ? (
        <Loading label={words.loading} />
      ) : list.state === "failed" ? (
        <View style={styles.beside}>
          <Notice
            kind="red"
            text={words.failed}
            action={{ label: "Try again", spokenLabel: `Try again: ${title}`, onPress: list.retry }}
          />
        </View>
      ) : list.state === "offline" ? (
        <Text style={styles.quiet}>{words.offline}</Text>
      ) : isEmpty(list.data) ? (
        <Text style={styles.quiet}>{words.empty}</Text>
      ) : (
        children(list.data)
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  beside: { paddingHorizontal: space.lg },
  quiet: { ...text.note, color: color.sub, paddingHorizontal: space.xl, paddingBottom: space.sm },
});
