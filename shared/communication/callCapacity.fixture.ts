// A synthetic meeting at capacity (Connect 2.0 T041.03), for tests only: 25
// (the plan's gate) or 50 (the product limit) mixed people (web, Android, iOS and guests; some with the camera off) in a
// fake LiveKit room that keeps count of the video subscriptions. It proves
// layout, paging and subscription rules, not media: real clients at this size
// are the lab procedure in docs/connect-2.0/lab/MEETING_CAPACITY.md.

type Listener = (...args: any[]) => void;

export interface SyntheticPublication {
  trackSid: string;
  kind: "audio" | "video";
  source: "camera" | "microphone" | "screen_share";
  isMuted: boolean;
  /** Set for publications that can be subscribed (remote ones). */
  isDesired?: boolean;
  isSubscribed?: boolean;
  track?: object;
  setSubscribed?: (on: boolean) => void;
}

export interface SyntheticParticipant {
  identity: string;
  name: string;
  isLocal: boolean;
  platform: "web" | "android" | "ios" | "guest";
  connectionQuality: string;
  isMicrophoneEnabled: boolean;
  trackPublications: Map<string, SyntheticPublication>;
}

export interface SyntheticMeeting {
  room: {
    localParticipant: SyntheticParticipant;
    remoteParticipants: Map<string, SyntheticParticipant>;
    on(event: string, listener: Listener): void;
    off(event: string, listener: Listener): void;
    emit(event: string, ...args: unknown[]): void;
    listenerCount(): number;
  };
  people: SyntheticParticipant[];
  /** What useTracks returns: a camera reference or placeholder each, and the shared screens. */
  refs(): { participant: SyntheticParticipant; source: string; publication?: SyntheticPublication }[];
  share(identity: string): SyntheticPublication;
  unshare(identity: string): void;
  leave(identity: string): void;
  speak(...identities: string[]): void;
  /** Tile keys of the remote videos this device receives. */
  receiving(): string[];
  /** Remote microphones this device receives. */
  hearing(): number;
}

const PLATFORMS = ["web", "android", "ios", "guest"] as const;

/** `size` people with oneself ("p00"); every fifth remote camera is off. */
export function syntheticMeeting(size = 25): SyntheticMeeting {
  const listeners = new Map<string, Set<Listener>>();
  const publication = (owner: string, source: SyntheticPublication["source"], remote: boolean): SyntheticPublication => {
    const item: SyntheticPublication = {
      trackSid: `${owner}-${source}`,
      kind: source === "microphone" ? "audio" : "video",
      source,
      isMuted: false,
      track: {},
    };
    if (!remote) return item;
    // Auto-subscribed on publish, like LiveKit with autoSubscribe.
    item.isDesired = item.isSubscribed = true;
    item.setSubscribed = (on) => {
      item.isDesired = item.isSubscribed = on;
      item.track = on ? {} : undefined;
    };
    return item;
  };
  const people = Array.from({ length: size }, (_, i): SyntheticParticipant => {
    const identity = `p${String(i).padStart(2, "0")}`;
    const own = [publication(identity, "microphone", i > 0)];
    if (i === 0 || i % 5 !== 0) own.push(publication(identity, "camera", i > 0));
    return {
      identity,
      name: `Person ${i}`,
      isLocal: i === 0,
      platform: PLATFORMS[i % PLATFORMS.length],
      connectionQuality: "excellent",
      isMicrophoneEnabled: i % 3 !== 2,
      trackPublications: new Map(own.map((p) => [p.trackSid, p])),
    };
  });
  const remoteParticipants = new Map(people.slice(1).map((p) => [p.identity, p]));
  const room: SyntheticMeeting["room"] = {
    localParticipant: people[0],
    remoteParticipants,
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    off(event, listener) {
      listeners.get(event)?.delete(listener);
    },
    emit(event, ...args) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(...args);
    },
    listenerCount: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
  };
  const everyone = () => [people[0], ...remoteParticipants.values()];
  const find = (identity: string) => everyone().find((p) => p.identity === identity)!;
  const remotePublications = () =>
    [...remoteParticipants.values()].flatMap((p) => [...p.trackPublications.values()].map((item) => ({ p, item })));
  return {
    room,
    people,
    refs: () =>
      everyone().flatMap((participant) => {
        const of = (source: string) => [...participant.trackPublications.values()].find((item) => item.source === source);
        const screen = of("screen_share");
        return [
          { participant, source: "camera", publication: of("camera") },
          ...(screen ? [{ participant, source: "screen_share", publication: screen }] : []),
        ];
      }),
    share(identity) {
      const participant = find(identity);
      const item = publication(identity, "screen_share", !participant.isLocal);
      participant.trackPublications.set(item.trackSid, item);
      if (!participant.isLocal) room.emit("trackPublished", item, participant);
      return item;
    },
    unshare: (identity) => void find(identity).trackPublications.delete(`${identity}-screen_share`),
    leave(identity) {
      const participant = find(identity);
      remoteParticipants.delete(identity);
      room.emit("participantDisconnected", participant);
    },
    speak: (...identities) => room.emit("activeSpeakersChanged", identities.map(find)),
    receiving: () =>
      remotePublications()
        .filter(({ item }) => item.kind === "video" && item.isSubscribed)
        .map(({ p, item }) => `${p.identity}:${item.source}`)
        .sort(),
    hearing: () => remotePublications().filter(({ item }) => item.kind === "audio" && item.isSubscribed).length,
  };
}
