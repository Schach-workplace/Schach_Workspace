// The button of a meeting form was pressed while something is missing or wrong: the page goes to the first field with
// it, and a message says what to do.
import { useEffect, useRef, useState } from "react";
import { useWindowDimensions, type HostInstance, type ScrollViewInstance } from "react-native";
import { useMessage } from "../../ui/Message";
import { size, space } from "../../ui/theme";
import { useReduceMotion } from "../../ui/useMotion";
import type { MeetingField, MeetingIssue } from "./meetingFormCheck";

// The fields of the repeat rule stand together
const PLACE: Partial<Record<MeetingField, MeetingField>> = { length: "start", days: "ends", every: "ends" };

export function useFirstIssue(issues: readonly MeetingIssue[]) {
  const say = useMessage();
  const reduceMotion = useReduceMotion();
  const [tried, setTried] = useState(false);
  const [target, setTarget] = useState<{ field: MeetingField } | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const content = useRef<HostInstance>(null);
  const places = useRef(new Map<MeetingField, HostInstance>());
  // The message lies over the top of the page, so the field stops below it
  const room = space.lg * 2 + size.messageCard * useWindowDimensions().fontScale;
  useEffect(() => {
    const place = target && places.current.get(PLACE[target.field] ?? target.field);
    if (!place) return;
    // Both on the window: their distance is the place on the page, however far it is scrolled
    content.current?.measureInWindow((_x, top) => {
      place.measureInWindow((_left, y) => {
        scroll.current?.scrollTo({ y: Math.max(0, y - top - room), animated: !reduceMotion });
      });
    });
  }, [target, reduceMotion, room]);

  const errors: Partial<Record<MeetingField, string>> = {};
  for (const { field, error, missing } of issues) if (tried || !missing) errors[field] ??= error;
  return {
    scroll,
    content,
    errors,
    onPlace: (field: MeetingField, view: HostInstance | null) => {
      if (view) places.current.set(field, view);
      else places.current.delete(field);
    },
    /** False when the form can be sent. */
    show: (): boolean => {
      const [first] = issues;
      if (!first) return false;
      setTried(true);
      setTarget({ field: first.field });
      say({
        kind: "missing",
        title: issues.length > 1 ? `${issues.length} things are missing or wrong` : first.note,
        detail: first.error,
      });
      return true;
    },
    /** A new, empty form complains about nothing. */
    reset: () => setTried(false),
  };
}
