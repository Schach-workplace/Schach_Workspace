// Where the call is drawn (Connect 2.0 T041.01). A React Native sheet is its
// own window (Android) or presented controller (iOS): it covers everything
// drawn at the app's root, and iOS refuses to present the call screen from
// under it. So the call is drawn in the topmost window: each sheet has an
// outlet, like the feedback banner's layer, and the app's root has one.
//
// No LiveKit imports: sheets exist in builds without calling too.
import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";

let content: ReactNode = null;
let fullScreen = false;
let root: symbol | undefined;
const sheets: symbol[] = [];
let place: symbol | undefined;
const listeners = new Set<() => void>();

function arrange() {
  const open = place !== undefined && (place === root || sheets.includes(place));
  // The full call screen covers everything: it stays where it opened. The
  // card moves to a sheet that opens and back when the sheet closes.
  if (!fullScreen || !open) place = sheets.at(-1) ?? root;
  for (const listener of [...listeners]) listener();
}

/** Draws the call's content in the topmost outlet while mounted. */
export function CallOutletContent({ full, children }: { full: boolean; children: ReactNode }) {
  useLayoutEffect(() => {
    content = children;
    fullScreen = full;
    arrange();
  });
  useLayoutEffect(
    () => () => {
      content = null;
      fullScreen = false;
      arrange();
    },
    [],
  );
  return null;
}

/** Put one at the app's root, and one (`sheet`) inside every sheet or modal screen. */
export function CallOutlet({ sheet = false }: { sheet?: boolean }) {
  const [key] = useState(() => Symbol());
  useLayoutEffect(() => {
    if (sheet) sheets.push(key);
    else root = key;
    arrange();
    return () => {
      if (sheet) sheets.splice(sheets.indexOf(key), 1);
      else if (root === key) root = undefined;
      arrange();
    };
  }, [key, sheet]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => (place === key ? content : null),
  );
}
