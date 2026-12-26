// M8-T08.1: the tiles of a group call from the room (LiveKit) and from the server (who still rings).
import { useEffect, useRef, useState } from "react";
import { useRoomContext, useTracks, type TrackReferenceOrPlaceholder } from "@livekit/react-native";
import { Track } from "livekit-client";
import { noStageSignals, startStageSession } from "../../../../../shared/communication/callStage";
import { qualityIndicator, type VideoSubscriptions } from "../../../../../shared/communication/callVideo";
import type { CallPerson } from "../engine/callPeople";
import type { CallRoomState } from "../engine/callRoomContext";
import { GONE_TILE_MS, groupLayout, hasTile, matchPeople, type GroupTile } from "./groupModel";

// Everybody has a camera tile, with or without a picture. A picture on another page is published but not received
const SOURCES = [
  { source: Track.Source.Camera, withPlaceholder: true },
  { source: Track.Source.ScreenShare, withPlaceholder: false },
];
const TRACK_OPTIONS = { onlySubscribed: false };

/** The IDs whose tile had its five seconds. `ended` is the list of IDs that are over now. */
function useGoneTiles(ended: readonly string[]) {
  const [gone, setGone] = useState<readonly string[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const key = ended.join("\n");
  useEffect(() => {
    for (const id of key ? key.split("\n") : []) {
      if (timers.current.has(id)) continue;
      timers.current.set(id, setTimeout(() => setGone((old) => [...old, id]), GONE_TILE_MS));
    }
  }, [key]);
  useEffect(() => {
    const running = timers.current;
    return () => {
      for (const timer of running.values()) clearTimeout(timer);
      running.clear();
    };
  }, []);
  return gone.filter((id) => ended.includes(id));
}

export function useGroupStage({ window: place, media, people, nameOf }: Pick<CallRoomState, "window" | "media"> & {
  /** Everybody but me, from callPeople(). */
  people: readonly CallPerson[];
  nameOf: (userId: string) => string;
}) {
  const { view, memory, remember, dispatch } = place;
  const room = useRoomContext();
  const refs = useTracks(SOURCES, TRACK_OPTIONS);
  const [signals, setSignals] = useState(noStageSignals);
  const session = useRef<VideoSubscriptions | undefined>(undefined);

  useEffect(() => {
    if (!room) return;
    const started = startStageSession(room, setSignals);
    session.current = started;
    return () => {
      started.stop();
      session.current = undefined;
    };
  }, [room]);

  const cameras = refs.filter((ref) => ref.source === Track.Source.Camera);
  const others = cameras.filter((ref) => !ref.participant.isLocal);
  const { users, away } = matchPeople(
    others.map(({ participant }) => ({ identity: participant.identity, name: participant.name || participant.identity })),
    people,
    nameOf,
  );
  const gone = useGoneTiles(
    away.filter(({ state }) => state === "declined" || state === "did_not_answer").map(({ userId }) => userId),
  );
  const model = groupLayout({
    refs,
    away: away.filter((one) => hasTile(one, gone)),
    users,
    view,
    signals,
    media,
    previous: memory.current,
  });
  const { layout, video } = model;
  // useTracks() starts empty each time the page opens. Nobody is gone then: the pin and the order of the tiles wait
  const seen = refs.length > 0;
  useEffect(() => {
    if (seen) remember(layout);
  });
  const wanted = video.subscribe && [...video.subscribe].sort().join("\n");
  useEffect(() => {
    if (wanted === undefined) session.current?.hold();
    else session.current?.want(new Set(wanted ? wanted.split("\n") : []));
  }, [wanted, room]);
  useEffect(() => {
    if (seen && layout.pinLost) dispatch({ type: "pin_lost" });
  }, [seen, layout.pinLost, dispatch]);

  const tiles = layout.order.flatMap((key): GroupTile[] => {
    const person = model.people.get(key);
    const ref = model.refs.get(key);
    if (!person || !ref) return [];
    const waiting = "away" in ref ? ref.away : null;
    const known = users.get(person.identity);
    return [
      {
        key,
        person,
        userId: waiting?.userId ?? known?.userId ?? "",
        state: waiting?.state ?? (known?.state === "reconnecting" ? "reconnecting" : "in_call"),
        speaking: person.source === "camera" && signals.active === person.identity,
        pinned: layout.pinned === key,
        weak: !person.local && person.source === "camera" && !!qualityIndicator(signals.quality.get(person.identity))?.weak,
      },
    ];
  });
  return {
    tiles,
    away,
    page: layout.page,
    shown: video.show,
    /** Somebody else shows their screen. */
    otherPresents: !!layout.remoteShare,
    trackOf: (key: string): TrackReferenceOrPlaceholder | undefined => {
      const ref = model.refs.get(key);
      return ref && !("away" in ref) ? ref : undefined;
    },
    /** People in the room, with me. */
    inCall: Math.max(1, cameras.length),
  };
}
