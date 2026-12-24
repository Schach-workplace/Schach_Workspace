// Long pages load by themselves: the next part comes when the end is about one screen away.
// The button stays under the rows: for a failed try, and for people who do not scroll.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { Button } from "./Button";
import { icons } from "./icons";
import { space } from "./theme";

class ScrollEnd {
  at = 0;
  height = 0;
  content = 0;
  private readonly listeners = new Set<() => void>();

  near() {
    return this.height > 0 && this.content > 0 && this.content - this.at - this.height < this.height;
  }
  listen(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  private tell() {
    for (const listener of [...this.listeners]) listener();
  }
  scrolled = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    this.at = nativeEvent.contentOffset.y;
    this.tell();
  };
  laidOut = ({ nativeEvent }: LayoutChangeEvent) => {
    this.height = nativeEvent.layout.height;
    this.tell();
  };
  resized = (_width: number, height: number) => {
    this.content = height;
    this.tell();
  };
}

const EndContext = createContext<ScrollEnd | null>(null);
export const ScrollEndProvider = EndContext.Provider;

/** For Screen and Sheet: give its three handlers to the ScrollView and the object to ScrollEndProvider. */
export function useScrollEnd(): ScrollEnd {
  const [end] = useState(() => new ScrollEnd());
  return end;
}

export type AutoMore = {
  more: boolean; // there is a next part
  busy: boolean;
  failed: boolean; // after a failure only the button asks again
  load: () => void;
};

/** In a page of <Screen> or <Sheet>, for a list at its end. A FlatList uses onEndReached instead. */
export function useAutoMore({ more, busy, failed, load }: AutoMore) {
  const end = useContext(EndContext);
  const askedAt = useRef(0); // height of the page at the last question. Nothing new came: do not ask again
  useEffect(() => {
    if (!end || !more || busy || failed) return;
    const look = () => {
      if (!end.near() || askedAt.current === end.content) return;
      askedAt.current = end.content;
      load();
    };
    look();
    return end.listen(look);
  }, [end, more, busy, failed, load]);
}

/** The first rows of a long list that is already on the phone. More are drawn when the end comes near. */
export function useRowsInSteps<T>(rows: readonly T[], step = 30) {
  const [count, setCount] = useState(step);
  const more = rows.length > count;
  return { rows: more ? rows.slice(0, count) : rows, more, showMore: () => setCount((now) => now + step) };
}

export type LoadMoreProps = Partial<Omit<AutoMore, "load">> & { load: () => void; label?: string; testID?: string };

/** The end of a long list: loads by itself, and is a button as well. */
export function LoadMore({ more = true, busy = false, failed = false, load, label = "Show more", testID }: LoadMoreProps) {
  useAutoMore({ more, busy, failed, load });
  if (!more) return null;
  return (
    <View style={styles.end}>
      <Button
        label={failed ? "Try again" : label}
        icon={failed ? icons.retry : icons.expand}
        busy={busy}
        busyLabel="Loading…"
        onPress={load}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  end: { alignItems: "flex-start", paddingHorizontal: space.lg, paddingVertical: space.md },
});
