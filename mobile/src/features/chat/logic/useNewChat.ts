// M7-T02.4: starts a direct message, a group or a channel. A second press never makes a second chat.
import { useEffect, useRef, useState } from "react";
import {
  channelTypeRequest,
  compareCategories,
  compareSpaces,
  type ChannelType,
  type NavSnapshot,
} from "../../../../../shared/communication/spaces";
import { parseTagText } from "../../../../../shared/communication/threads";
import { client } from "../../../client";
import { useEverybody } from "../../meetings/useCompanyPeople";
import type { useWorkspace } from "../../shell/WorkspaceProvider";

export type NewChatKind = "dm" | "group" | "channel";
export type NewChatWorkspace = Pick<ReturnType<typeof useWorkspace>, "company" | "session" | "work" | "refresh">;
/** Where a new channel starts: a space or a category that was opened. */
export type NewChatPlace = { spaceId?: string; categoryId?: string };

export function useNewChat(
  w: NewChatWorkspace,
  { nav, initial, onOpen }: { nav: NavSnapshot; initial: NewChatPlace | null; onOpen: (id: string) => void },
) {
  const [kind, setKind] = useState<NewChatKind>(initial ? "channel" : "dm");
  const [title, setTitle] = useState("");
  const [search, setSearch] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  // T019: standard (company-visible), private or announcement channel,
  // optional topic, and placement in a space and category. The server
  // decides whether this user may create a channel there.
  const [channelKind, setChannelKind] = useState<ChannelType>("private");
  const [topic, setTopic] = useState("");
  // T022.03: a forum channel lists its top-level messages as topics.
  const [forum, setForum] = useState(false);
  const [tagText, setTagText] = useState("");
  const [spaceId, setSpaceId] = useState(initial?.spaceId ?? "");
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  const creating = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const publicChannel = kind === "channel" && channelTypeRequest(channelKind).public;
  const query = search.trim().toLowerCase();
  const colleagues = useEverybody(w.company, w.work?.people, w.session?.user.id);

  /** @param participantIds the chosen people, or the one person of a direct message. */
  async function create(participantIds = ids) {
    if (creating.current) return;
    const tags = parseTagText(tagText);
    if (kind === "channel" && forum && tags.error) {
      setError(tags.error);
      return;
    }
    creating.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await client.request<{ id: string }>(
        `/companies/${w.company}/conversations`,
        "POST",
        {
          kind,
          ...(kind !== "dm" ? { title: title.trim() } : {}),
          public: kind === "channel" && publicChannel,
          participantIds,
          ...(kind === "channel" && channelKind === "announcement"
            ? { postingPolicy: "announcement" }
            : {}),
          ...(kind === "channel" && spaceId ? { spaceId } : {}),
          ...(kind === "channel" && spaceId && categoryId ? { categoryId } : {}),
          ...(kind === "channel" && topic.trim() ? { topic: topic.trim() } : {}),
          ...(kind === "channel" && forum ? { layout: "forum", forumTags: tags.tags } : {}),
        },
      );
      if (!alive.current) return;
      await w.refresh();
      if (alive.current) onOpen(result.id);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      creating.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return {
    kind,
    /** Starts again with nobody chosen. */
    setKind: (next: NewChatKind) => {
      setKind(next);
      setIds([]);
    },
    title,
    setTitle,
    search,
    setSearch,
    /** The people of the whole company that fit the typed name, without yourself. */
    people: colleagues.people.filter((person) => person.name.toLowerCase().includes(query)),
    /** Everybody, also while a name is typed. */
    everybody: colleagues.people,
    /** Only the people of your own work are there. Undefined when all of them are. */
    readPeopleAgain: colleagues.failed ? colleagues.retry : undefined,
    searching: !!query,
    ids,
    /** Chooses a person, or takes the choice back. */
    toggle: (id: string) =>
      setIds((old) => (old.includes(id) ? old.filter((one) => one !== id) : [...old, id])),
    channelKind,
    setChannelKind,
    /** Everyone in the company can read it. */
    publicChannel,
    topic,
    setTopic,
    forum,
    setForum,
    tagText,
    setTagText,
    /** The spaces where this person may make a channel. */
    spaces: nav.spaces
      .filter((s) => !s.archived && (s.canCreateChannel || s.id === initial?.spaceId))
      .sort(compareSpaces),
    spaceId,
    /** "" is no space. The category belongs to the space and starts again. */
    setSpaceId: (id: string) => {
      setSpaceId(id);
      setCategoryId("");
    },
    categories: nav.categories.filter((c) => c.spaceId === spaceId).sort(compareCategories),
    categoryId,
    setCategoryId,
    /** A group and a channel need a name, and people unless everyone can join. */
    ready: !!title.trim() && (publicChannel || !!ids.length),
    create,
    busy,
    error,
  };
}
