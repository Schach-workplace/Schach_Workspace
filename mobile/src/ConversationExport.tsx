import { automatedLabel } from "../../shared/communication/attribution";
import { randomUUID } from "expo-crypto";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { FlatList } from "react-native";
import { Action, Sheet, ui } from "./ConnectUI";
import { Box, Checkbox, Text, TextInput } from "./GluestackUI";
import { StatusNotice } from "./MobileUI";
import { client } from "./client";
import { copy } from "./copy";
import { colors, space } from "./mobileTheme";
import { formatWorkDate } from "./workDates";
import type { Message } from "./Workspace";
import { chatMediaBody } from "../../shared/communication/media";
import {
  EXPORT_SELECTION_LIMIT as limit,
  INDEPENDENT_COPY_CONFIRMATION,
  changedExportSelection,
  exportFingerprint,
  exportRequestBody,
  frozenExportRetryKey,
  recallExportRetryKey,
  rememberExportRetryKey,
  toggleExportSelection,
} from "../../shared/communication/exportSelection";

const checkRow = {
  flexDirection: "row",
  justifyContent: "flex-start",
  alignItems: "flex-start",
  gap: space.sm,
} as const;
const copyLabel = INDEPENDENT_COPY_CONFIRMATION;

export default function ConversationExport({
  root,
  version,
  messages,
  timezone,
  current,
  onClose,
}: {
  root: string;
  version: number;
  messages: Message[];
  timezone?: string;
  current: () => boolean;
  onClose: () => void;
}) {
  const rows = useMemo(() => messages.filter((message) => !message.removed).reverse(), [messages]);
  const revisions = useMemo(() => new Map(rows.map((message) => [message.id, message.revision])), [rows]);
  const liveRevisions = useRef(revisions);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => { liveRevisions.current = revisions; }, [revisions]);

  const [selection, setSelection] = useState<Record<string, number>>({});
  const [purpose, setPurpose] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retryKey, setRetryKey] = useState("");
  const [error, setError] = useState("");
  const active = useRef(false);
  const count = Object.keys(selection).length;
  const changed = changedExportSelection(selection, rows).length > 0;
  const ready = count > 0 && !!purpose.trim() && acknowledged && !changed;

  function select(message: Message, checked: boolean) {
    setSelection((previous) => ({ ...toggleExportSelection(previous, message, checked).selection }));
  }

  function selectNewest() {
    setSelection((previous) => {
      let next: Record<string, number> = previous;
      for (const message of rows) {
        const result = toggleExportSelection(next, message, true);
        if (result.limited) break;
        next = { ...result.selection };
      }
      return next;
    });
  }

  async function exportMessages() {
    const allowed = () =>
      mounted.current && current() &&
      Object.entries(selection).every(([id, revision]) => liveRevisions.current.get(id) === revision);
    if (!ready || active.current || !allowed()) return;
    active.current = true;
    setBusy(true);
    setError("");
    // The frozen key is kept per conversation (root) beyond this sheet, so
    // reopening after an ambiguous failure replays the same audit.
    const frozen = frozenExportRetryKey(recallExportRetryKey(root), exportFingerprint(selection, purpose), randomUUID);
    rememberExportRetryKey(root, frozen);
    const attempt = frozen.key;
    setRetryKey(attempt);
    try {
      const result = await client.request<unknown>(root + "/exports", "POST", exportRequestBody({
        policyVersion: version,
        loaded: [...rows].reverse(),
        selection,
        purpose,
        retryKey: attempt,
      }));
      if (!allowed()) return;
      const { shareDocument } = await import("./shareDocument");
      await shareDocument("Schach-selected-messages.json", JSON.stringify(result, null, 2), allowed, {
        mimeType: "application/json",
        UTI: "public.json",
        dialogTitle: "Share selected messages",
      });
      // Completed: a later export is a new review with a new audit.
      rememberExportRetryKey(root, null);
      if (allowed()) onClose();
    } catch (cause) {
      if (allowed()) setError(cause instanceof Error ? cause.message : "Could not export the selected messages.");
    } finally {
      active.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <Sheet
      title="Export messages"
      scroll={false}
      busy={busy}
      onClose={onClose}
      footer={
        <Action
          title={retryKey ? "Retry export" : "Export selected messages"}
          primary
          busy={busy}
          disabled={!ready}
          onPress={() => void exportMessages()}
        />
      }
    >
      <FlatList
        data={rows}
        keyExtractor={(message) => message.id}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={copy.stack}
        ListHeaderComponent={
          <Box style={copy.stack}>
            <StatusNotice>
              Export up to 100 loaded messages. The export is recorded and excludes attachment files.
              An exported copy can be shared outside this conversation and cannot be recalled.
            </StatusNotice>
            <Text style={copy.text}>Purpose</Text>
            <TextInput
              accessibilityLabel="Export purpose"
              value={purpose}
              onChangeText={setPurpose}
              editable={!retryKey}
              placeholder="Why do you need a copy?"
              placeholderTextColor={colors.secondary}
              maxLength={1000}
              style={ui.input}
            />
            <Checkbox
              value="independent-copy"
              accessibilityLabel={copyLabel}
              aria-label={copyLabel}
              isChecked={acknowledged}
              onChange={setAcknowledged}
              isDisabled={!!retryKey}
              style={[ui.action, checkRow]}
            >
              <Text accessible={false} style={copy.text}>{acknowledged ? "☑" : "☐"}</Text>
              <Checkbox.Label style={[copy.text, { flex: 1 }]}>{copyLabel}</Checkbox.Label>
            </Checkbox>
            <Text style={ui.subtitle} accessibilityLiveRegion="polite">
              {count} of {limit} messages selected
              {count >= limit ? ". Selection limit reached — clear a message to choose another." : ""}
            </Text>
            <Action
              title={`Select newest ${limit}`}
              disabled={!!retryKey || count >= Math.min(limit, rows.length)}
              onPress={selectNewest}
            />
            {changed && <StatusNotice tone="error">A selected message changed. Close and review the current messages before exporting.</StatusNotice>}
            {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
          </Box>
        }
        renderItem={({ item }) => {
          const body = chatMediaBody(item.body, item) || "Message with attachment";
          const label = [formatWorkDate(item.createdAt, timezone), automatedLabel(item.automation), body.slice(0, 140)].filter(Boolean).join(" · ");
          const checked = Object.hasOwn(selection, item.id);
          return (
            <Checkbox
              value={item.id}
              accessibilityLabel={label}
              aria-label={label}
              isChecked={checked}
              isDisabled={!!retryKey || (!checked && count >= limit)}
              onChange={(checked) => select(item, checked)}
              style={[ui.action, checkRow, checked ? ui.selected : ui.secondary]}
            >
              <Text accessible={false} style={copy.text}>{checked ? "☑" : "☐"}</Text>
              <Checkbox.Label style={[copy.text, { flex: 1 }]}>{label}</Checkbox.Label>
            </Checkbox>
          );
        }}
      />
    </Sheet>
  );
}
