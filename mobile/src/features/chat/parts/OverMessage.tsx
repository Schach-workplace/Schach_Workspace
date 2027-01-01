// A small bubble that floats over the chosen message, as the quick reactions do. It stands over the list and not in it,
// because Android cuts off what is larger than its row and takes no tap there.
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "../../../ui/theme";

/** The row of the message, in points from the top of the list, and how high the list is. */
export type RowPlace = { top: number; bottom: number; room: number };

export type ViewRef = ComponentRef<typeof View>;

const GAP = space.xs;

/** The top of the bubble: over the message, or under it, or at the top of the list over a very long message. */
export function placeOver({ top, bottom, room }: RowPlace, height: number): number | null {
  if (bottom <= 0 || top >= room) return null; // scrolled away
  if (top - height >= GAP) return top - height;
  if (bottom + GAP + height <= room - GAP) return bottom + GAP;
  return GAP;
}

/** Finds the row again after everything that can move it. While the person scrolls the bubble is away. */
export function useOverMessage(id: string) {
  const row = useRef<ViewRef>(null);
  const layer = useRef<ViewRef>(null);
  const [found, setFound] = useState<(RowPlace & { id: string }) | null>(null);
  const hide = useCallback(() => setFound(null), []);
  const look = useCallback(() => {
    if (!id) return;
    requestAnimationFrame(() => {
      if (!row.current || !layer.current) return setFound(null);
      layer.current.measureInWindow((_x, listTop, _width, room) => {
        row.current?.measureInWindow((_left, y, _wide, height) =>
          setFound({ id, top: y - listTop, bottom: y - listTop + height, room }),
        );
      });
    });
  }, [id]);
  useEffect(look, [look]);
  return { row, layer, place: found?.id === id ? found : null, look, hide };
}

export type OverMessageProps = { layer: RefObject<ViewRef | null>; place: RowPlace | null; own: boolean; children?: ReactNode };

export function OverMessage({ layer, place, own, children }: OverMessageProps) {
  const [height, setHeight] = useState(0);
  const top = place && placeOver(place, height);
  return (
    <View ref={layer} collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {children && top !== null ? (
        <View
          testID="over-message"
          pointerEvents="box-none"
          onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
          // Its height is known after the first picture
          style={[styles.bubble, own && styles.own, { top }, !height && styles.unseen]}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: { position: "absolute", left: space.near, right: space.near, alignItems: "flex-start" },
  own: { alignItems: "flex-end" },
  unseen: { opacity: 0 },
});
