// M3-T01.3 (G-HOME-D06): the five pictures of Home, one after the other. The choice to pause them is
// remembered on this phone, for each person.
import { useEffect, useState } from "react";
import { useReduceMotion } from "../../ui/useMotion";
import { phoneValues } from "../shell/lastCompany";
import type { CompanyLook } from "../look/companyLook";
import { PRODUCTS } from "./ProductPicture";

export const PICTURE_MS = 5000;
export const picturesKey = (userId: string) => "schach.home-pictures." + userId;

export function usePictures(userId: string, visible: boolean, look: CompanyLook = "schach") {
  const reduceMotion = useReduceMotion();
  const [choice, setChoice] = useState<{ userId: string; paused: boolean } | null>(null);
  const [shown, setShown] = useState(0); // 0: the opening ends with this picture
  const known = choice?.userId === userId;
  const paused = known && choice.paused;

  useEffect(() => {
    let live = true;
    phoneValues
      .get(picturesKey(userId))
      .catch(() => null)
      .then((kept) => {
        // A tap in the meantime is newer than what the phone remembers
        if (live) setChoice((now) => (now?.userId === userId ? now : { userId, paused: kept === "paused" }));
      });
    return () => {
      live = false;
    };
  }, [userId]);

  // Not before the phone has told the choice: a paused picture must not change once
  const moves = visible && known && !paused && !reduceMotion;
  useEffect(() => {
    if (!moves) return;
    const timer = setInterval(() => setShown((n) => n + 1), PICTURE_MS);
    return () => clearInterval(timer);
  }, [moves]);

  return {
    product: PRODUCTS[look][shown % PRODUCTS[look].length],
    /** A picture was there before this one, so it fades in. */
    changed: shown > 0,
    paused,
    /** With "reduce motion" nothing moves by itself, so there is nothing to pause. */
    canPause: !reduceMotion,
    toggle: () => {
      setChoice({ userId, paused: !paused });
      void phoneValues.set(picturesKey(userId), paused ? "playing" : "paused").catch(() => undefined);
    },
  };
}
