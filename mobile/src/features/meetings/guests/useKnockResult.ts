// M9-T14.3: what the host reads after an answer. "Joined" comes only when the person is really in the room, with
// the microphone as it is there.
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { useMessage } from "../../../ui/Message";
import { refusedDetail, type Knock } from "./knocks";

/** After this time the message "is joining" makes place. */
export const COMING_MS = 45_000;

/** The person in the room, or null while they are not there. */
export type InRoom = (knock: Knock) => { microphone: boolean } | null;

/** `inRoom` is left out before the meeting: nobody can be in the room then. */
export function useKnockResult(inRoom?: InRoom) {
  const say = useMessage();
  const [coming, setComing] = useState<readonly Knock[]>([]);

  const arrived = inRoom ? coming.filter((knock) => inRoom(knock)) : [];
  const arrivedKeys = arrived.map(({ key }) => key).join(" ");
  const tell = useEffectEvent(() => {
    const last = arrived.at(-1);
    const there = last && inRoom?.(last);
    if (!last || !there) return;
    const word = there.microphone ? "on" : "off";
    say({
      kind: "done",
      title: `${last.short} joined`,
      detail: last.entry.guest ? `Guest, microphone ${word}.` : `Microphone ${word}.`,
    });
    setComing((all) => all.filter((one) => !arrived.includes(one)));
  });
  useEffect(() => {
    if (!arrivedKeys) return;
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) tell();
    });
    return () => {
      waits = false;
    };
  }, [arrivedKeys]);

  const last = coming.at(-1);
  const lastKey = last?.key;
  const giveUp = useEffectEvent(() => {
    if (last) say({ kind: "info", title: `${last.short} has not come in yet`, detail: "They can join when they are ready." });
    setComing([]);
  });
  useEffect(() => {
    if (!lastKey) return;
    const timer = setTimeout(() => giveUp(), COMING_MS);
    return () => clearTimeout(timer);
  }, [lastKey]);

  const live = !!inRoom;
  const approved = useCallback(
    (knock: Knock) => {
      if (!live) {
        say({ kind: "done", title: `${knock.short} can join`, detail: "You approved the request." });
        return;
      }
      setComing((all) => [...all, knock]);
      say({ kind: "working", title: `${knock.short} is joining`, detail: "You approved the request." });
    },
    [live, say],
  );
  const refused = useCallback(
    (knock: Knock, onUndo?: () => void) =>
      say({
        kind: "refused",
        title: `${knock.short} was not let in`,
        detail: refusedDetail(knock),
        action: onUndo ? { label: "Undo", onPress: onUndo } : undefined,
      }),
    [say],
  );
  /** Another host was faster, or the person went away. */
  const settled = useCallback(
    ({ short }: Knock, letIn: boolean) =>
      say(
        letIn
          ? { kind: "info", title: `Someone already let ${short} in` }
          : { kind: "info", title: `${short} is not waiting any more`, detail: "Another host answered, or they left." },
      ),
    [say],
  );
  const undone = useCallback(
    ({ short }: Knock, problem?: string) =>
      say(
        problem
          ? { kind: "failed", title: "This was not undone", detail: problem }
          : { kind: "done", title: `${short} is waiting again` },
      ),
    [say],
  );
  return { approved, refused, settled, undone };
}
