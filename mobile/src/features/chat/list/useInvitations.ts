// M7-T11.4 (G-CHAT-C17, G-CHAT-A11): invitations to private chats, and joining with a pasted link.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  pendingInvitations,
  rememberRoomInvitations,
  rememberedRoomInvitations,
  type RoomInvitation,
} from "../../../../../shared/communication/membership";
import { client } from "../../../client";
import { useMessage } from "../../../ui/Message";
import { notSentMessage } from "../../shell/keepForm";
import type { AppMessage } from "../../shell/messages";

/** What a refusal means for the person. Other errors keep the invitation, for a new try. */
const REFUSED: Readonly<Record<string, AppMessage>> = {
  invitation_unavailable: {
    kind: "missing",
    title: "This invitation was used, taken back or is too old",
    detail: "Ask for a new one.",
  },
  room_banned: { kind: "refused", title: "You cannot join this chat", detail: "Ask a manager of the chat." },
  already_member: { kind: "info", title: "You are already in this chat", detail: "You find it in the list." },
};

/** Give the page a key of company and person: the invitations belong to them. */
export function useInvitations({
  company,
  userId,
  onJoined,
}: {
  company: string;
  userId: string;
  onJoined: (chatId: string) => void;
}) {
  const say = useMessage();
  const [rows, setRows] = useState<RoomInvitation[]>(() => rememberedRoomInvitations(company, userId));
  const [busy, setBusy] = useState(""); // the invitation that waits for its answer, or "link"
  const answering = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const base = `/companies/${company}/connect/v2/room-invitations`;

  const keep = useCallback((next: RoomInvitation[]) => {
    rememberRoomInvitations(company, userId, next);
    setRows(next);
  }, [company, userId]);

  useFocusEffect(
    useCallback(() => {
      if (!company || !userId) return;
      let live = true;
      const generation = client.generation;
      client.request<{ invitations?: RoomInvitation[] }>(base).then(
        (answer) => {
          if (live && generation === client.generation) keep(pendingInvitations(answer.invitations ?? []));
        },
        () => {}, // the last known ones stay, and the connection strip tells about the internet
      );
      return () => {
        live = false;
      };
    }, [base, company, userId, keep]),
  );

  /** Gives back what went wrong, or null. */
  async function answer(what: string, path: string, body: object, title: string): Promise<AppMessage | null> {
    if (answering.current) return null;
    answering.current = true;
    setBusy(what);
    const generation = client.generation;
    const current = () => alive.current && generation === client.generation;
    try {
      const { conversationId } = await client.request<{ conversationId?: string }>(base + path, "POST", body);
      if (!current()) return null;
      keep(rows.filter(({ id }) => id !== what));
      if (conversationId && !path.endsWith("/decline")) onJoined(conversationId);
      return null;
    } catch (error) {
      if (!current()) return null;
      const refused = REFUSED[(error as { code?: string } | null)?.code ?? ""];
      if (refused) keep(rows.filter(({ id }) => id !== what));
      return refused ?? notSentMessage(error, { title });
    } finally {
      answering.current = false;
      if (alive.current) setBusy("");
    }
  }

  const tell = (problem: AppMessage | null) => {
    if (problem) say(problem);
  };
  return {
    rows,
    busy,
    join: (id: string) => answer(id, `/${id}/accept`, {}, "You did not join the chat").then(tell),
    decline: (id: string) => answer(id, `/${id}/decline`, {}, "Invitation not declined").then(tell),
    /** The sheet stays open and shows the problem itself. */
    joinWithToken: async (token: string) => {
      const problem = await answer("link", "/accept", { token }, "You did not join the chat");
      return problem ? [problem.title, problem.detail].filter(Boolean).join(". ") : "";
    },
  };
}
