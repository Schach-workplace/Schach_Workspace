import { useState } from "react";
import { Action, ui } from "./ConnectUI";
import { Text, TextInput } from "./GluestackUI";
import { SectionHeading, StatusNotice, Surface, mobileUI } from "./MobileUI";
import { useExecutionMutation } from "./execution";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import { useRamInput } from "./ramInput";
import type { Conversation, Message } from "./Workspace";

export default function WorkActionDeclaration({ conversation, source, onDeclared }: {
  conversation: Conversation;
  source: Message;
  onDeclared: () => void;
}) {
  const scope = [conversation.id, "action-split", source.id, source.revision, conversation.version].join(":");
  const [expanded, setExpanded] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [count, setCount] = useState(0);
  const [input, setInput, retire] = useRamInput(scope, "workActions", "");
  const sent = useUnsavedForm(!!input.trim());
  const action = useExecutionMutation(scope, [source.id]);
  const titles = input.split("\n").map((line) => line.trim()).filter(Boolean);
  const valid = titles.length >= 2 && titles.length <= 20 && new Set(titles).size === titles.length &&
    titles.every((title) => [...title].length <= 240);
  const frozen = action.busy || !!action.attempt;
  return (
    <Surface>
      <Action title="Split into separate work actions" expanded={expanded || !!action.attempt}
        onPress={() => setExpanded((value) => !value)} />
      {(expanded || action.attempt) && (
        <>
          <SectionHeading title="Action titles" description="Enter 2 to 20 distinct titles, one per line. Review each title before registering it in this conversation." />
          <TextInput style={ui.input} accessibilityLabel="Separate work action titles" multiline
            value={input} editable={!frozen} maxLength={4820}
            onChangeText={(value) => { setInput(value); setConfirmed(false); setCount(0); }} />
          <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
            {count ? `${count} separate actions declared. Choose an action when creating a task.` : `${titles.length} action titles`}
          </Text>
          {!!action.error && <StatusNotice tone="error">{action.error}</StatusNotice>}
          {!action.attempt && (
            <Action title="I reviewed these action titles" selected={confirmed}
              disabled={!valid || action.busy} onPress={() => setConfirmed((value) => !value)} />
          )}
          <Action title={action.attempt ? "Retry same action declaration" : "Declare separate work actions"}
            primary busy={action.busy} disabled={!action.attempt && (!valid || !confirmed)}
            onPress={() => {
              void action.execute<{ actionIds: string[] }>(
                `/conversations/${encodeURIComponent(conversation.id)}/work-actions`,
                {
                  anchorMessageId: source.id, sourceRevision: source.revision,
                  expectedPolicyVersion: conversation.version, titles,
                },
                "POST",
                (result) => {
                  sent();
                  retire(input);
                  setConfirmed(false);
                  setCount(result.actionIds.length);
                  onDeclared();
                },
              ).catch(() => {});
            }} />
        </>
      )}
    </Surface>
  );
}
