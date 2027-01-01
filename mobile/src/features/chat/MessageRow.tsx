import type { ReactNode, Ref } from "react";
import { View } from "react-native";
import { attachmentDeleted, attachmentUnavailable, chatMediaBody } from "../../../../shared/communication/media";
import { messageReceipt, type ReceiptsView } from "../../../../shared/communication/receipts";
import { messageMentionTargets, messagePreview } from "../../../../shared/communication/richText";
import { forwardSourceText, omittedAttachmentsText } from "../../../../shared/communication/scheduling";
import { client } from "../../client";
import { MeetingInviteCard } from "../meetings/MeetingInviteCard";
import type { Message, WorkTask } from "../shell/workspaceTypes";
import { LinkCards, type LinkCardsProps } from "./boards/LinkCard";
import { ChatPhoto } from "./ChatPhoto";
import { clockWords } from "./logic/chatTime";
import { isBigEmoji } from "./parts/bigEmoji";
import { Bubble, sentState, type BubbleFrameProps } from "./parts/Bubble";
import { FileBubble } from "./parts/FileBubble";
import { linkActions, MessageText, type LinkTarget } from "./parts/MessageText";
import { TaskButton } from "./parts/TaskButton";
import { documentName } from "./select/messageWords";
import type { ViewRef } from "./parts/OverMessage";
import { ReactionSign } from "./parts/ReactionSign";
import { ThreadLine } from "./threads/ThreadLine";
import { VoiceNote } from "./VoiceNote";

/** What every message of one chat needs. */
export type MessageTools = {
  company: string;
  conversation: string;
  foreground: boolean;
  me: string;
  direct: boolean; // a chat between two people
  names: Record<string, string>;
  receipts: ReceiptsView | null;
  tasks: readonly Pick<WorkTask, "id" | "code" | "title">[]; // the tasks this person can open
  original: (id: string) => Message | undefined; // a loaded message
  roomTitle: (id?: string) => string | undefined;
  playing: string; // the voice note that plays
  onPlay: (id: string) => void;
  onOptions: (message: Message) => void; // chooses the message, or lets go of it
  chosenRow?: Ref<ViewRef>; // the one chosen message, for the signs that float over it
  chosen?: readonly string[]; // while messages are chosen, a tap on a photo or a file chooses too
  onGoTo: (messageId: string) => void;
  onLink: (target: LinkTarget) => void;
  onLinkFailed: () => void;
  onTask: (id: string) => void;
  onView: (message: Message, mediaId: string) => void; // a photo, a video or a file
  onBoard: LinkCardsProps["onOpenBoard"];
  // Only in the chat itself: "3 answers" under a message, which opens its thread
  answers?: ReadonlyMap<string, number>;
  onThread?: (message: Message) => void;
};

export type MessageRowProps = { message: Message; follows: boolean; tools: MessageTools };

const NO_NAME = "Company member";

/** The words of a message in one line, for a quote and for the screen reader. */
export function shortWords(message: Message, names: Record<string, string>, most = 1000): string {
  if (message.removed) return "Message removed";
  if (message.format === "meeting-invitation") return "Meeting invitation";
  const body = chatMediaBody(message.body, message);
  const words = messagePreview(body, { format: message.format, mentions: messageMentionTargets(message, names) }, most);
  if (words) return words;
  if (message.images?.length) return "Photo";
  return message.recordings?.some(({ kind }) => kind === "audio") ? "Voice note" : "File";
}

/** The first task whose number stands in the words. */
export function taskIn(body: string, tasks: MessageTools["tasks"]) {
  for (const [code] of body.matchAll(/\b[A-Z][A-Z0-9]*-\d+\b/g)) {
    const task = tasks.find((one) => one.code === code);
    if (task) return task;
  }
  return undefined;
}

// One message of the server, with an orange edge while it is chosen
export function MessageRow(props: MessageRowProps) {
  const { message, tools } = props;
  const chosen = !!tools.chosen?.includes(message.id);
  return (
    <View ref={chosen ? tools.chosenRow : undefined} collapsable={false} testID={chosen ? "chat-chosen" : undefined}>
      <Bubbles {...props} />
      {tools.onThread ? (
        <ThreadLine
          count={tools.answers?.get(message.id) ?? 0}
          own={message.senderId === tools.me}
          onOpen={() => tools.onThread?.(message)}
        />
      ) : null}
    </View>
  );
}

// Its words, then each photo, voice note and file as a bubble of its own
function Bubbles({ message: m, follows, tools: t }: MessageRowProps) {
  const own = m.senderId === t.me;
  const name = m.external?.name ?? t.names[m.senderId] ?? NO_NAME;
  const first = m.replyToId ? t.original(m.replyToId) : undefined;
  const source = m.forwardedFrom;
  const nameOf = (one: Message) =>
    one.senderId === t.me ? "You" : (one.external?.name ?? t.names[one.senderId] ?? NO_NAME);
  const frame: BubbleFrameProps = {
    name,
    own,
    showName: !t.direct && !follows,
    time: clockWords(m.createdAt),
    ...(own && !m.removed ? sentState(messageReceipt(t.receipts, m.sequence), t.direct) : {}),
    edited: m.revision > 1,
    removed: m.removed,
    automated: m.automation ? m.automation.workflowName || true : false,
    guest: m.external ? m.external.organization || true : false,
    forwarded: source
      ? [
          forwardSourceText(source, source.accessible ? t.roomTitle(source.conversationId) : undefined),
          omittedAttachmentsText(source.omittedAttachments),
        ]
          .filter(Boolean)
          .join(", ")
      : undefined,
    quote: m.replyToId
      ? {
          name: first ? nameOf(first) : "Earlier message",
          words: first ? shortWords(first, t.names, 200) : "Tap to go to it",
          onPress: () => t.onGoTo(m.replyToId),
        }
      : undefined,
    follows,
    chosen: !!t.chosen?.includes(m.id),
    onOptions: m.removed ? undefined : () => t.onOptions(m),
    testID: `chat-message-${m.id}`,
  };
  if (m.removed) return <Bubble {...frame} words="Message removed" />;
  if (m.format === "meeting-invitation")
    return (
      <Bubble {...frame} words="Meeting invitation" controls>
        <MeetingInviteCard
          company={t.company}
          conversation={t.conversation}
          message={m.id}
          foreground={t.foreground}
        />
      </Bubble>
    );

  const fileName = documentName(m);
  const body = fileName ? "" : chatMediaBody(m.body, m);
  const media = t.foreground ? (m.mediaIds ?? []) : [];
  const task = taskIn(body, t.tasks);
  const extras = !body ? null : (
    <>
      {task?.code ? (
        <TaskButton code={task.code} title={task.title} onPress={() => t.onTask(task.id)} testID="chat-task" />
      ) : null}
      <LinkCards
        body={m.body}
        companyId={t.company}
        canOpenConversation={(id) => t.roomTitle(id) !== undefined}
        onOpenBoard={t.onBoard}
      />
    </>
  );
  const links = { server: client.endpoint, onMessageLink: t.onLink, onLinkFailed: t.onLinkFailed };
  const text = body ? (
    <MessageText
      body={body}
      format={m.format}
      mentions={messageMentionTargets(m, t.names)}
      own={own}
      {...links}
    />
  ) : null;
  const actions = body ? linkActions(body, m.format, links) : undefined;
  // Under the last bubble of the message. A tap opens the options, where I can react too
  const signs = m.reactions?.length ? (
    <ReactionSign
      reactions={m.reactions.map(({ emoji, count, reacted }) => ({ emoji, count, mine: reacted }))}
      onPress={() => t.onOptions(m)}
    />
  ) : null;
  const under = (last: boolean, more: ReactNode = null) =>
    last && signs ? (
      <>
        {signs}
        {more}
      </>
    ) : (
      (more ?? undefined)
    );

  // One photo keeps its words under it
  const single = media.length === 1 && m.images?.some(({ id }) => id === media[0]) && !attachmentUnavailable(m, media[0]) && !attachmentDeleted(m, media[0]);
  const rows: ReactNode[] = [];
  if (body && !single)
    rows.push(
      <Bubble key="text" {...frame} words={shortWords(m, t.names)} bare={isBigEmoji(body)} actions={actions} after={under(!media.length, extras)}>
        {text}
      </Bubble>,
    );
  const view = (id: string) => (t.chosen?.length ? t.onOptions(m) : t.onView(m, id));
  for (const id of media) {
    const later = rows.length > 0;
    const last = id === media.at(-1);
    const part: BubbleFrameProps = later
      ? { ...frame, showName: false, quote: undefined, forwarded: undefined, automated: false, guest: false, follows: true, testID: undefined, after: under(last) }
      : { ...frame, after: under(last) };
    const image = m.images?.find((file) => file.id === id);
    const recording = m.recordings?.find((file) => file.id === id);
    const document = m.documents?.find((file) => file.id === id);
    // The server does not send the name of a deleted file any more. Alone in a message, the words are its name
    if (attachmentDeleted(m, id)) rows.push(<FileBubble key={id} {...part} fileName={fileName || "File"} file="deleted" />);
    else if (attachmentUnavailable(m, id))
      rows.push(<FileBubble key={id} {...part} fileName={(image ?? recording ?? document)?.fileName ?? (fileName || "File")} file="gone" />);
    else if (image)
      rows.push(
        <ChatPhoto
          key={id}
          {...part}
          company={t.company}
          conversation={t.conversation}
          image={image}
          caption={single ? text : undefined}
          captionWords={single && body ? shortWords(m, t.names) : undefined}
          actions={single ? actions : undefined}
          after={under(last, single ? extras : null)}
          onOpen={() => view(id)}
        />,
      );
    else if (recording?.kind === "audio")
      rows.push(
        <VoiceNote
          key={id}
          {...part}
          company={t.company}
          conversation={t.conversation}
          recording={recording}
          active={t.playing === id}
          onPlay={() => t.onPlay(id)}
        />,
      );
    else
      rows.push(
        <FileBubble
          key={id}
          {...part}
          fileName={(recording ?? document)?.fileName ?? (fileName || "File")}
          bytes={(recording ?? document)?.size}
          onOpen={() => view(id)}
        />,
      );
  }
  return rows;
}
