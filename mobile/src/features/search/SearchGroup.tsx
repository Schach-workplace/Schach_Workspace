import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../ui/Button";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { space } from "../../ui/theme";
import type { SearchPart } from "./useSearch";

export type SearchGroupProps<T> = {
  title: string; // "People"
  part: SearchPart<T>;
  row: (item: T) => ReactNode; // with a key
};

// One group of results: a few rows, "See all", then 20 more at a time. A group that failed says so alone.
export function SearchGroup<T>({ title, part, row }: SearchGroupProps<T>) {
  const words = title.toLowerCase();
  if (part.state === "failed")
    return (
      <View>
        <SectionTitle title={title} />
        <View style={styles.inside}>
          {part.hint ? (
            <Notice text={part.hint} />
          ) : (
            <Notice
              kind="red"
              text={`Could not search ${words}.`}
              action={{ label: "Try again", spokenLabel: `Try again to search ${words}`, onPress: part.retry }}
            />
          )}
        </View>
      </View>
    );
  if (part.state !== "ready" || !part.items.length) return null;
  const { seeAll, seeLess, showMore } = part;
  return (
    <View>
      <SectionTitle
        title={title}
        end={
          seeAll ? (
            <TextButton label="See all" spokenLabel={`See all ${words}`} onPress={seeAll} />
          ) : seeLess ? (
            <TextButton label="See less" spokenLabel={`See less ${words}`} onPress={seeLess} />
          ) : undefined
        }
      />
      {part.rows.map(row)}
      {showMore ? (
        <View style={[styles.inside, styles.more]}>
          <Button kind="line" label="Show more" spokenLabel={`Show more ${words}`} busy={part.busy} onPress={showMore} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  inside: { paddingHorizontal: space.lg, paddingVertical: space.xs },
  more: { alignItems: "center", paddingVertical: space.md },
});
