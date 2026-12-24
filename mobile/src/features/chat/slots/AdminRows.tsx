import ExternalGuests from "../../../ExternalGuests";
import RoomAutomations from "../../../RoomAutomations";
import { RoomMembership } from "../../../RoomMembership";
import { icons } from "../../../ui/icons";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { ToolRow } from "../details/ToolRow";
import type { ChatDetails } from "../details/useChatDetails";

export type AdminRowsProps = { details: ChatDetails; onChanged: () => Promise<void> };

// M7-T20 gives these their new pages. Until then the tools of today open
export function AdminRows({ details, onChanged }: AdminRowsProps) {
  const w = useWorkspace();
  const { company, conversation, members, me, direct, rights } = details;
  const allowed = conversation.forwarding !== "deny";
  return (
    <>
      {direct ? null : (
        <>
          <ToolRow icon={icons.letIn} label="Who can join" testID="details-join">
            <RoomMembership
              company={company}
              conversation={conversation}
              members={members}
              me={me}
              people={w.work?.people ?? []}
              onChanged={onChanged}
              onError={w.setError}
            />
          </ToolRow>
          <ToolRow icon={icons.repeat} label="Automations" mayBeEmpty testID="details-automations">
            <RoomAutomations conversation={conversation.id} />
          </ToolRow>
        </>
      )}
      {conversation.kind === "channel" && (rights.guests || conversation.externalShared) ? (
        <ToolRow icon={icons.guestLink} label="People from outside" mayBeEmpty testID="details-guests">
          <ExternalGuests
            company={company}
            conversationId={conversation.id}
            fullHistoryAllowed={conversation.historyVisibility === "full"}
            onChanged={onChanged}
          />
        </ToolRow>
      ) : null}
      {rights.forwarding ? (
        <ToolRow
          icon={icons.forward}
          label={allowed ? "Stop forwarding and export" : "Allow forwarding and export"}
          second={allowed ? "Messages of this chat can be forwarded" : "Messages of this chat stay here"}
          onPress={() => void details.forward(!allowed)}
          testID="details-forwarding"
        />
      ) : null}
    </>
  );
}
