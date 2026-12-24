// Scrolls a long form to the first field that has something wrong. The page gives every field a place.
import { useCallback, useEffect, useRef, useState } from "react";
import { useWindowDimensions, type HostInstance, type ScrollViewInstance } from "react-native";
import { size, space } from "../../ui/theme";
import { useReduceMotion } from "../../ui/useMotion";

export function useFormPlaces<F extends string>() {
  const scroll = useRef<ScrollViewInstance>(null);
  const content = useRef<HostInstance>(null);
  const places = useRef(new Map<F, HostInstance>());
  const [target, setTarget] = useState<{ field: F } | null>(null);
  const reduceMotion = useReduceMotion();
  // The message "… is missing" lies over the top of the page, so the field stops below it
  const room = space.lg * 2 + size.messageCard * useWindowDimensions().fontScale;

  useEffect(() => {
    const place = target && places.current.get(target.field);
    if (!place) return;
    // Both on the window: their distance is the place on the page, however far it is scrolled
    content.current?.measureInWindow((_x, top) => {
      place.measureInWindow((_left, y) => {
        scroll.current?.scrollTo({ y: Math.max(0, y - top - room), animated: !reduceMotion });
      });
    });
  }, [target, reduceMotion, room]);

  const onPlace = useCallback((field: F, view: HostInstance | null) => {
    if (view) places.current.set(field, view);
    else places.current.delete(field);
  }, []);
  /** After the group of the field is open. */
  const goTo = useCallback((field: F) => setTarget({ field }), []);
  return { scroll, content, onPlace, goTo };
}
