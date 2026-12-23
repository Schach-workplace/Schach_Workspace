// What the person chose on the phone: less motion, larger text.
import { useEffect, useState } from "react";
import { AccessibilityInfo, useWindowDimensions } from "react-native";

// From here on the layout changes: things stand under each other instead of side by side.
export const LARGE_TEXT = 1.5;

// The last answer of the phone. The phone answers a moment after the question, so a part that opens
// later starts with the right value and can move from its first frame. Before the first answer: no motion.
let lastAnswer = true;

// True when the person wants less motion. Then show the end state directly.
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(lastAnswer);
  useEffect(() => {
    let live = true;
    let changed = false; // a change is newer than the first answer
    const learn = (answer: boolean) => {
      lastAnswer = answer;
      setReduce(answer);
    };
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", (next) => {
      changed = true;
      learn(next);
    });
    AccessibilityInfo.isReduceMotionEnabled()
      .then((first) => {
        if (live && !changed) learn(first);
      })
      .catch(() => undefined); // no answer: keep still
    return () => {
      live = false;
      listener.remove();
    };
  }, []);
  return reduce;
}

export type TextSize = { scale: number; large: boolean };

export const textSize = (scale: number): TextSize => ({ scale, large: scale >= LARGE_TEXT });

// How much larger the person made the text. 1 is normal, 2 is 200%.
export function useTextSize(): TextSize {
  return textSize(useWindowDimensions().fontScale);
}
