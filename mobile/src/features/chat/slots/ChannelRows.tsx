import ChannelDetails from "../../../ChannelDetails";
import { icons } from "../../../ui/icons";
import type { Conversation } from "../../shell/workspaceTypes";
import { ToolRow } from "../details/ToolRow";

export type ChannelRowsProps = { conversation: Conversation; onChanged: () => Promise<void> };

// M7-T17 gives channels their new pages. Until then the tool of today opens: topic, place, tags and favourites
export function ChannelRows({ conversation, onChanged }: ChannelRowsProps) {
  const channel = conversation.kind === "channel";
  return (
    <ToolRow
      icon={channel ? icons.info : icons.tag}
      label={channel ? "About this channel" : "Favourites"}
      second={channel ? "Topic, place and favourites" : undefined}
      testID="details-channel"
    >
      <ChannelDetails conversation={conversation} onChanged={onChanged} />
    </ToolRow>
  );
}
