import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "../../../ui/theme";
import { Part, State } from "../../gallery/Show";
import { LONG_NAME, missingPicture, nothing, picture } from "../../gallery/examples";
import { Bubble, type BubbleProps, type BubbleState } from "./Bubble";
import { CallLine } from "./CallLine";
import { DayChip } from "./DayChip";
import { FileBubble, type FileState } from "./FileBubble";
import { MessageText } from "./MessageText";
import { PhotoBubble } from "./PhotoBubble";
import { ReactionSign } from "./ReactionSign";
import { TaskButton } from "./TaskButton";
import { VoiceBubble } from "./VoiceBubble";
import { isBigEmoji } from "./bigEmoji";
import type { ChatCall } from "./chatEntries";

const ME = "me";
const ADITI = "Aditi Rao";
const STATES: readonly BubbleState[] = ["waiting", "sending", "sent", "received", "seen", "notSent"];
const FILES: readonly Exclude<FileState, "ready">[] = ["uploading", "checking", "refused", "gone"];
const LONG_LINK = "https://files.example/projects/phoenix-tower/drawings/podium/revision-c/sheet-14-of-18-final.pdf";
const FORMATS = [
  "**Bold**, _italic_, ~~strike~~, `code` and a [link](https://files.example)",
  "- one point",
  "- a second point that is longer than one line of the bubble",
  "1. first",
  "2. second",
  "> said before",
  "```",
  "code block",
  "```",
  "@Dev Kulkarni please look",
].join("\n");
const DEV = [{ userId: "dev", name: "Dev Kulkarni" }];

// Every part of a conversation in every state. The first two show the drawings ChatEmojiBig and ChatCallLog.
// Only the page with the shared parts opens it, and only in a development build.
export function ChatPartsGallery() {
  return (
    <>
      <Part name="Conversation">
        <Chat id="chat-emoji-big" label="Drawing ChatEmojiBig">
          <DayChip label="Today" />
          <Words body="The slab is finished." time="4:10 pm" />
          <Words body="🏗️🎉" time="4:10 pm" follows />
          <Words body="👏🏽" own time="4:12 pm" state="seen" />
          <Words body="Great work, thank you 🙏" own time="4:12 pm" state="seen" follows />
        </Chat>
        <Chat id="chat-call-log" label="Drawing ChatCallLog">
          <DayChip label="Today" />
          <Words body="Can you call me about the pour?" time="2:40 pm" />
          <Call call={{ ...TALKED, createdBy: ME }} time="2:44 pm" />
          <Call call={{ kind: "video", state: "missed" }} time="3:10 pm" />
          <Call
            call={{ ...TALKED, kind: "video", createdBy: ME, phase: "failed", endedAt: "2026-12-24T09:02:05Z" }}
            time="3:15 pm"
          />
          <Call call={{ createdBy: ME, state: "missed" }} time="3:20 pm" follows />
        </Chat>
      </Part>
      <Part name="Bubble">
        <Chat id="chat-states" label="My message: every state, and in a group">
          {STATES.map((state) => (
            <Words key={state} body="I will check it today." own time="4:20 pm" state={state} follows />
          ))}
          <Words body="I will check it today." own time="4:20 pm" state="seen" seenBy={5} follows />
        </Chat>
        <Chat id="chat-labels" label="Edited, removed, automatic, from outside, forwarded">
          <Words body="The slab pour moves to Monday." showName time="11:50 am" edited />
          <Words body="The slab pour moves to Monday." own time="11:50 am" state="seen" edited />
          <Words body="Nobody sees this" showName time="11:50 am" removed />
          <Words body="Nobody sees this" own time="11:50 am" removed />
          <Words body="3 tasks are late." showName time="8:00 am" automated="Daily report" />
          <Words body="We deliver at 9." name="Imran Shaikh" showName guest="Mehta Works" time="8:10 am" />
          <Words body="We deliver at 9." own time="8:12 am" state="sent" forwarded="Forwarded from Site team" />
        </Chat>
        <Chat id="chat-long" label="Long name, long words, a long link">
          <Words
            body={`Donaudampfschifffahrtsgesellschaftskapitänsmütze\n${LONG_LINK}`}
            name={LONG_NAME}
            showName
            guest={LONG_NAME}
            time="4:10 pm"
          />
          <Words body={LONG_LINK} own time="4:12 pm" state="waiting" edited />
        </Chat>
        <Chat id="chat-under" label="Answer, reactions, task">
          <Words
            body="Yes. Here they are."
            own
            time="12:18 pm"
            state="seen"
            quote={{ name: ADITI, words: "Can you send the revised podium drawings before the site meeting?", onPress: nothing }}
            after={<ReactionSign reactions={[{ emoji: "👍", count: 1 }]} onPress={nothing} />}
          />
          <Words
            body="Thanks. Please add them to SCH-1001 too."
            time="12:26 pm"
            quote={{ name: "You", words: "Photo", onPress: nothing }}
            after={
              <>
                <ReactionSign reactions={[{ emoji: "👍", count: 3, mine: true }, { emoji: "🎉", count: 1 }]} onPress={nothing} />
                <TaskButton code="SCH-1001" onPress={nothing} />
              </>
            }
          />
        </Chat>
        <Chat id="chat-frame" label="Frame for a card with its own buttons, for the meetings">
          <Bubble name={ADITI} words="Meeting invitation" time="12:30 pm" controls onOptions={nothing}>
            <MessageText body="The card of the meeting stands here." />
            <TaskButton code="SCH-1001" onPress={nothing} />
          </Bubble>
        </Chat>
      </Part>
      <Part name="MessageText">
        <Chat id="chat-formats" label="All formats, on white and on charcoal">
          <Words body={FORMATS} format="connect.rich.v1" time="4:10 pm" />
          <Words body={FORMATS} format="connect.rich.v1" own time="4:12 pm" state="sent" />
        </Chat>
      </Part>
      <Part name="FileBubble">
        <Chat id="chat-files" label="Ready, without a size, every state">
          <FileBubble name={ADITI} fileName="Podium drawings, rev C" type="application/pdf" bytes={4.2 * 1024 * 1024} own time="12:19 pm" state="seen" onOpen={nothing} onOptions={nothing} />
          <FileBubble name={ADITI} fileName="Rework list, December.xlsx" time="10:04 am" onOpen={nothing} onOptions={nothing} />
          {FILES.map((file) => (
            <FileBubble key={file} name={ADITI} fileName="Podium drawings.pdf" file={file} progress={0.42} time="10:04 am" onOptions={nothing} follows />
          ))}
          <FileBubble name={ADITI} fileName={`${LONG_NAME}_drawings_podium_revision_c_final.pdf`} file="refused" own time="10:06 am" state="notSent" onOptions={nothing} />
        </Chat>
      </Part>
      <Part name="PhotoBubble">
        <Chat id="chat-photos" label="Ready, with words, loading, failed, refused">
          <PhotoBubble name="Ananya Nair" showName source={picture} time="11:21 am" onOpen={nothing} onOptions={nothing} />
          <PhotoBubble
            name={ADITI}
            own
            source={picture}
            caption={<MessageText body="North side" own />}
            captionWords="North side"
            time="11:22 am"
            state="seen"
            onOpen={nothing}
            onOptions={nothing}
          />
          <PhotoBubble name={ADITI} time="11:23 am" onOpen={nothing} onOptions={nothing} />
          <PhotoBubble name={ADITI} source={missingPicture} time="11:24 am" onRetry={nothing} onOptions={nothing} />
          <PhotoBubble name={ADITI} own photo="refused" time="11:25 am" state="notSent" onOptions={nothing} />
        </Chat>
      </Part>
      <Voice />
      <Part name="CallLine">
        <Chat id="chat-calls" label="All other kinds and results">
          <Call call={TALKED} time="1:00 pm" recap />
          <Call call={{ declined: true }} time="1:10 pm" />
          <Call call={{ createdBy: ME, declined: true }} time="1:20 pm" />
          <Call call={{ createdBy: ME, phase: "cancelled" }} time="1:30 pm" />
          <Call call={{ createdBy: ME, phase: "failed" }} time="1:40 pm" />
          <Call call={{ kind: "video", state: "active" }} time="1:50 pm" />
          <Call call={{ mode: "huddle", state: "active" }} time="2:00 pm" />
          <Call call={{ mode: "voice_room" }} time="2:10 pm" />
          <Call call={{ meeting: true }} time="2:20 pm" />
        </Chat>
      </Part>
    </>
  );
}

// The same ground and the same space at the sides as in the chat
function Chat({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <State id={id} label={label} on="page" wide>
      <View style={styles.chat}>{children}</View>
    </State>
  );
}

type WordsProps = Partial<BubbleProps> & { body: string; time: string; format?: string };

function Words({ body, format, own, name = ADITI, ...bubble }: WordsProps) {
  const bare = isBigEmoji(body);
  return (
    <Bubble {...bubble} name={name} own={own} words={body} bare={bare} onOptions={nothing}>
      <MessageText body={body} format={format} mentions={DEV} own={own && !bare} />
    </Bubble>
  );
}

const TALKED: Partial<ChatCall> = {
  answered: true,
  connectedAt: "2026-12-24T09:00:00Z",
  endedAt: "2026-12-24T09:04:12Z",
};

type CallProps = { call: Partial<ChatCall>; time: string; follows?: boolean; recap?: boolean };

function Call({ call, time, follows, recap = false }: CallProps) {
  const row: ChatCall = { id: time, kind: "audio", state: "ended", createdBy: "aditi", createdAt: "2026-12-24T09:00:00Z", ...call };
  return (
    <CallLine
      call={row}
      user={ME}
      name={ADITI}
      time={time}
      follows={follows}
      onCall={nothing}
      onOpen={nothing}
      onRecap={recap ? nothing : undefined}
    />
  );
}

const LENGTH = 14;

function Voice() {
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(5);
  return (
    <Part name="VoiceBubble">
      <Chat id="chat-voice" label="Ready, length not known, playing, loading, failed, refused">
        <VoiceBubble name="Vikram Desai" showName length={LENGTH} time="9:52 am" onToggle={nothing} onOptions={nothing} />
        <VoiceBubble name="Vikram Desai" time="9:53 am" onToggle={nothing} onOptions={nothing} follows />
        <VoiceBubble
          name={ADITI}
          own
          length={LENGTH}
          position={position}
          playing={playing}
          time="9:54 am"
          state="seen"
          onToggle={() => setPlaying(!playing)}
          onSeek={setPosition}
          onOptions={nothing}
        />
        <VoiceBubble name={ADITI} length={LENGTH} loading time="9:55 am" onToggle={nothing} onOptions={nothing} />
        <VoiceBubble name={ADITI} length={LENGTH} failed time="9:56 am" onToggle={nothing} onOptions={nothing} />
        <VoiceBubble name={ADITI} note="refused" time="9:57 am" onToggle={nothing} onOptions={nothing} />
      </Chat>
    </Part>
  );
}

const styles = StyleSheet.create({
  chat: { paddingHorizontal: space.near, paddingVertical: space.md },
});
