// M11-T31.2: every file that was sent in this chat.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  CHANNEL_FILE_KIND_LABELS,
  filterChannelFiles,
  formatFileSize,
  type ChannelFile,
  type ChannelFileKind,
} from "../../../../../shared/communication/channelFiles";
import { Button } from "../../../ui/Button";
import { FileRow } from "../../../ui/FileRow";
import { FilterChip } from "../../../ui/FilterChip";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useAutoMore } from "../../../ui/loadMore";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SearchField } from "../../../ui/SearchField";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { dayWords } from "../logic/chatTime";
import { LINK_SHARED, SHARE_FAILED, shareLinkTo, type KnowledgeRoom } from "./boardTransport";
import { KnowledgeState } from "./KnowledgeState";
import { useOpenFile, useRoomFiles } from "./useRoomKnowledge";

const KINDS = Object.keys(CHANNEL_FILE_KIND_LABELS) as ChannelFileKind[];

export function FilesPart({ room }: { room: KnowledgeRoom }) {
  const { conversationId } = room;
  const say = useMessage();
  const { page, loading, problem, loadMore, retry } = useRoomFiles(room);
  const { openFile } = useOpenFile(room.download);
  const [kind, setKind] = useState<ChannelFileKind | "all">("all");
  const [query, setQuery] = useState("");
  // Closing keeps the file, so that the words do not change while the sheet goes down
  const [menu, setMenu] = useState<{ file: ChannelFile; open: boolean } | null>(null);
  const [now] = useState(() => new Date());
  useAutoMore({ more: !!page?.nextCursor, busy: loading, failed: !!problem, load: loadMore });

  const files = page?.files ?? [];
  const shown = filterChannelFiles(files, kind, query);
  const closeMenu = () => setMenu((last) => last && { ...last, open: false });

  async function open(file: ChannelFile) {
    closeMenu();
    say({ kind: "working", title: "Opening the file", detail: file.fileName });
    const failure = await openFile(conversationId, file);
    if (failure) say({ kind: "failed", title: "The file did not open", detail: failure });
  }
  async function share(file: ChannelFile) {
    closeMenu();
    const shared = await shareLinkTo(room, { kind: "file", conversationId, mediaId: file.id });
    if (shared) say({ kind: "info", title: "Link to the file", detail: LINK_SHARED });
    else say({ kind: "failed", title: "Link not shared", detail: SHARE_FAILED });
  }

  if (!page) {
    if (problem) return <KnowledgeState problem={problem} what="The files" onRetry={retry} />;
    return <Loading label="Loading the files" />;
  }
  if (!files.length && !loading && !problem)
    return <ScreenState icon={icons.attach} title="No files yet" detail="Files that people send in this chat are listed here." />;
  return (
    <>
      <View style={styles.search}>
        <SearchField label="Find a file" value={query} onChange={setQuery} />
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Kind of file" style={styles.chips}>
        <FilterChip label="All files" choice="one" on={kind === "all"} onPress={() => setKind("all")} />
        {KINDS.map((one) => (
          <FilterChip
            key={one}
            label={CHANNEL_FILE_KIND_LABELS[one]}
            choice="one"
            on={kind === one}
            onPress={() => setKind(one)}
          />
        ))}
      </View>
      {problem ? (
        <View style={styles.notice}>
          <Notice kind="red" text={problem.text} action={{ label: "Try again", onPress: retry }} />
        </View>
      ) : null}
      {files.length && !shown.length ? (
        <Text style={styles.words}>
          {page.nextCursor ? "No file fits here. Load more to look at older files." : "No file fits. Change the word or the kind."}
        </Text>
      ) : null}
      {shown.map((file) => (
        <FileRow
          key={file.id}
          name={file.fileName}
          type={file.mimeType}
          size={[formatFileSize(file.size), dayWords(file.createdAt, now)].filter(Boolean).join(", ")}
          state={file.state === "unavailable" ? "unavailable" : "ready"}
          onPress={() => setMenu({ file, open: true })}
          testID="chat-file"
        />
      ))}
      {page.nextCursor ? (
        <View style={styles.more}>
          <Button label="Load more" busy={loading} busyLabel="Loading…" onPress={loadMore} />
        </View>
      ) : null}
      <Sheet open={!!menu?.open} title={menu?.file.fileName ?? "File"} onClose={closeMenu}>
        {menu ? (
          <>
            {menu.file.state === "unavailable" ? (
              <Text style={styles.words}>This file cannot be opened now.</Text>
            ) : (
              <MenuRow icon={icons.document} label="Open" onPress={() => void open(menu.file)} testID="file-open" />
            )}
            <MenuRow
              icon={icons.share}
              label="Share link"
              detail="Only people of this chat can open it"
              onPress={() => void share(menu.file)}
              testID="file-share"
            />
          </>
        ) : null}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: space.lg },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, padding: space.lg },
  notice: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  words: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.lg },
  more: { padding: space.lg, alignItems: "flex-start" },
});
