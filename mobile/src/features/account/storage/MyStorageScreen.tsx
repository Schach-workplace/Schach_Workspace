// No drawing: follows My account and Files. What the person stored in the company, how much of the 5 GB it uses, and
// saving and deleting it. Owner, 1 January 2027: a deleted file is gone for everybody, and a caution says so before.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { formatFileSize } from "../../../../../shared/communication/channelFiles";
import {
  STORAGE_KIND_LABELS,
  STORAGE_KINDS,
  storageAlmostFull,
  storageDeleteCaution,
  storageDownloadPath,
  storageFreeText,
  storageItemFacts,
  storageItemKey,
  storageItemTitle,
  storageNotesText,
  storageSaveName,
  storageUsedText,
  type StorageItem,
  type StorageKind,
} from "../../../../../shared/communication/storage";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { BarRow } from "../../../ui/BarRow";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FilterChip } from "../../../ui/FilterChip";
import { IconBox } from "../../../ui/IconBox";
import { icons, type AppIcon } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { LoadMore } from "../../../ui/loadMore";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ProgressBar } from "../../../ui/ProgressBar";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { border, color, space, text } from "../../../ui/theme";
import { useFileActions } from "../../chat/viewer/useFileActions";
import { notSentMessage } from "../../shell/keepForm";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useMyStorage } from "./useMyStorage";

const KIND_ICONS: Record<StorageKind, AppIcon> = {
  image: icons.picture,
  video: icons.play,
  audio: icons.speaking,
  document: icons.document,
  recording: icons.cameraOn,
  notes: icons.description,
};

// Another person, company or right: everything is read again
export function MyStorageScreen() {
  const w = useWorkspace();
  return <StoragePageOf key={[client.generation, w.session?.user.id, w.company, w.policyEpoch].join(":")} company={w.company} />;
}

function StoragePageOf({ company }: { company: string }) {
  const storage = useMyStorage(company);
  const say = useMessage();
  const files = useFileActions(`storage:${company}`, () => void storage.readAgain());
  const [opened, setOpened] = useState<StorageItem | null>(null);
  const [chosen, setChosen] = useState<readonly StorageItem[] | null>(null); // null: nobody is choosing
  const [asking, setAsking] = useState<readonly StorageItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const { sums, items, state, choice } = storage;
  const keys = new Set(chosen?.map(storageItemKey));
  const caution = storageDeleteCaution(asking ?? []);
  const bytes = (chosen ?? []).reduce((sum, { size }) => sum + size, 0);

  function toggle(item: StorageItem) {
    const key = storageItemKey(item);
    setChosen((old) => (keys.has(key) ? (old ?? []).filter((one) => storageItemKey(one) !== key) : [...(old ?? []), item]));
  }
  function ask(what: readonly StorageItem[]) {
    setOpened(null);
    setProblem("");
    setAsking(what);
  }
  async function remove() {
    if (!asking) return;
    setBusy(true);
    const { kept, error } = await storage.remove(asking);
    setBusy(false);
    const gone = asking.length - kept.length;
    if (kept.length) {
      const { title, detail } = notSentMessage(error, { title: gone ? `${kept.length} not deleted` : "Not deleted" });
      setAsking(kept);
      setChosen((old) => (old ? kept : null));
      setProblem([title, detail].filter(Boolean).join(". "));
      return;
    }
    const freed = asking.reduce((sum, { size }) => sum + size, 0);
    setAsking(null);
    setChosen(null);
    say({ kind: "done", title: gone === 1 ? "Deleted" : `${gone} deleted`, detail: `You got back ${formatFileSize(freed)}.` });
  }
  function save(item: StorageItem) {
    setOpened(null);
    const path = storageDownloadPath(item);
    void files.save({
      path: storage.root + (path ?? ""),
      name: storageSaveName(item),
      ...(path === null ? { text: () => storageNotesText(item, storage.notes) } : {}),
    });
  }
  function openChat(item: StorageItem) {
    setOpened(null);
    router.push({
      pathname: "/chat/[id]",
      params: { id: item.conversationId, company, ...(item.messageId ? { messageId: item.messageId } : {}) },
    });
  }

  return (
    <>
      <PageFrame
        page="/account/storage"
        title="My storage"
        testID="my-storage"
        onRefresh={() => void storage.readAgain()}
        strip={
          chosen ? (
            <ActionStrip note={chosen.length ? `${chosen.length} chosen, ${formatFileSize(bytes)}` : "Tap what you do not need"}>
              <Button
                kind="danger"
                label="Delete"
                icon={icons.remove}
                onPress={() =>
                  chosen.length ? ask(chosen) : say({ kind: "missing", title: "Nothing is chosen", detail: "Tap the files that you do not need." })
                }
                testID="storage-delete-chosen"
              />
            </ActionStrip>
          ) : undefined
        }
      >
        {!sums ? (
          state === "failed" ? (
            <ScreenState
              icon={icons.failed}
              title="Your storage did not load"
              detail="Check your connection, then try again."
              action={{ label: "Try again", icon: icons.retry, onPress: () => void storage.readAgain() }}
            />
          ) : (
            <Loading label="Counting your files" />
          )
        ) : (
          <>
            <View style={styles.sums} testID="storage-sums">
              <Text style={styles.used}>{storageUsedText(sums)}</Text>
              <ProgressBar
                thick
                value={sums.usedBytes}
                max={sums.limitBytes}
                of={storageAlmostFull(sums) ? "red" : "grey"}
                spokenLabel="Used storage"
                valueText={storageUsedText(sums)}
              />
              <Text style={styles.note}>{storageFreeText(sums)}. Files of tasks do not count.</Text>
              {storageAlmostFull(sums) ? (
                <Notice kind="red" text="Delete what you do not need. With a full storage you cannot send files or start a recording." />
              ) : null}
            </View>
            <View style={styles.kinds}>
              {sums.kinds.map(({ kind, count, bytes: size }) => (
                <BarRow
                  key={kind}
                  label={STORAGE_KIND_LABELS[kind]}
                  value={size}
                  max={sums.usedBytes}
                  valueText={formatFileSize(size)}
                  spokenLabel={`${STORAGE_KIND_LABELS[kind]}: ${count}, ${formatFileSize(size)}`}
                />
              ))}
            </View>

            <SectionTitle
              title="What you stored"
              end={
                items.length || chosen ? (
                  <TextButton
                    label={chosen ? "Cancel" : "Choose"}
                    spokenLabel={chosen ? "Stop choosing" : "Choose several"}
                    onPress={() => setChosen(chosen ? null : [])}
                    testID="storage-choose"
                  />
                ) : undefined
              }
            />
            <View style={styles.filters}>
              <View style={styles.chips}>
                <FilterChip choice="one" label="All" on={!choice.kind} onPress={() => storage.choose({ kind: "" })} />
                {STORAGE_KINDS.map((kind) => (
                  <FilterChip
                    key={kind}
                    choice="one"
                    label={STORAGE_KIND_LABELS[kind]}
                    on={choice.kind === kind}
                    onPress={() => storage.choose({ kind })}
                    testID={`storage-kind-${kind}`}
                  />
                ))}
              </View>
              <ChoiceSwitch
                label="Order"
                options={[{ value: "new", label: "Newest" }, { value: "large", label: "Largest" }]}
                value={choice.sort}
                onChange={(sort) => storage.choose({ sort })}
              />
            </View>

            {items.map((item, index) => {
              const key = storageItemKey(item);
              const on = keys.has(key);
              const title = storageItemTitle(item);
              const facts = storageItemFacts(item);
              return (
                <ListRow
                  key={key}
                  first={!index}
                  title={title}
                  second={facts}
                  chosen={on}
                  lead={<IconBox icon={chosen ? (on ? icons.check : icons.checkEmpty) : KIND_ICONS[item.kind]} />}
                  spokenLabel={[title, facts, chosen && (on ? "chosen" : "not chosen")].filter(Boolean).join(", ")}
                  onPress={() => (chosen ? toggle(item) : setOpened(item))}
                  testID={`storage-item-${index}`}
                />
              );
            })}
            {state === "loading" && !items.length ? <Loading label="Loading your files" /> : null}
            {state === "ready" && !items.length ? (
              <ScreenState
                icon={icons.document}
                title="Nothing here"
                detail="Files that you send in chats, recordings that you start and your meeting notes show here."
              />
            ) : null}
            <LoadMore
              more={storage.more || state === "failed"}
              busy={state === "more"}
              failed={state === "failed"}
              load={items.length && storage.more ? storage.loadMore : () => void storage.readAgain()}
              testID="storage-more"
            />
          </>
        )}
      </PageFrame>

      <Sheet open={!!opened} title={opened ? storageItemTitle(opened) : ""} onClose={() => setOpened(null)}>
        {opened ? (
          <>
            <Text style={styles.facts}>{storageItemFacts(opened)}</Text>
            {opened.canOpen ? (
              <>
                <MenuRow icon={icons.save} label="Save on this phone" onPress={() => save(opened)} testID="storage-save" />
                <MenuRow icon={icons.chat} label="Open the chat" onPress={() => openChat(opened)} testID="storage-open-chat" />
              </>
            ) : null}
            <MenuRow icon={icons.remove} label="Delete for everybody" danger onPress={() => ask([opened])} testID="storage-delete" />
          </>
        ) : null}
      </Sheet>
      <ConfirmSheet
        open={!!asking}
        danger
        final
        title={caution.title}
        confirmLabel={caution.confirm}
        confirmIcon={icons.remove}
        cancelLabel="Keep"
        busy={busy}
        busyLabel="Deleting…"
        error={problem || undefined}
        onConfirm={() => void remove()}
        onClose={() => setAsking(null)}
      >
        {caution.lines.map((line) => (
          <Text key={line} style={styles.caution}>
            {line}
          </Text>
        ))}
      </ConfirmSheet>
    </>
  );
}

const styles = StyleSheet.create({
  sums: {
    gap: space.near,
    padding: space.lg,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  used: { ...text.detailName, color: color.ink },
  note: { ...text.note, color: color.sub },
  kinds: { paddingHorizontal: space.lg, paddingVertical: space.near, backgroundColor: color.card },
  filters: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md, alignItems: "flex-start" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.near },
  facts: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.near },
  caution: { ...text.longText, color: color.ink },
});
