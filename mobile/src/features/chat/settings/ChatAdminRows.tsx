// M7-T17, M7-T20: the rows of the chat details that open the settings of a chat. A row shows only for people who may
// use its page; the page and the server check it again.
import { router, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  historyVisibilityOf,
  membershipActions,
  showHistoryVisibilityControl,
} from "../../../../../shared/communication/membership";
import { channelType, placementOptions, type ChannelType } from "../../../../../shared/communication/spaces";
import { useConnectNav } from "../../../navStore";
import { Card } from "../../../ui/Card";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { OnOff } from "../../../ui/OnOff";
import { Sheet } from "../../../ui/Sheet";
import { color, space, text } from "../../../ui/theme";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation } from "../../shell/workspaceTypes";
import { ToolRow } from "../details/ToolRow";
import { conversationFlags } from "../logic/conversationRights";
import { failedMessage } from "./sending";
import { LEADERS } from "./useRoom";

export type ChatAdminRowsProps = {
  conversation: Conversation; // with its permissions
  role?: string; // of this person in the chat: "owner"
};

export const CHANNEL_WORDS: Record<ChannelType, { label: string; detail: string }> = {
  standard: { label: "Standard", detail: "Everybody in the company can find it and join" },
  private: { label: "Private", detail: "Only invited people see it" },
  announcement: { label: "Announcement", detail: "Everybody reads. Only owners and moderators write" },
};

export type AdminPage = "settings" | "access" | "automations" | "guests" | "export";

/** Which pages this person sees for a chat (C-CHAT-30). */
export function adminPages(
  conversation: Conversation,
  { role, companyRole, placeable }: { role?: string; companyRole?: string; placeable: boolean },
): AdminPage[] {
  if (companyRole === "viewer") return conversation.externalShared ? ["guests"] : [];
  const channel = conversation.kind === "channel";
  const direct = conversation.kind === "dm";
  const flags = conversationFlags(conversation.permissions);
  const owner = role === "owner";
  const leader = LEADERS.includes(companyRole ?? "");
  const actions = membershipActions(conversation.permissions, conversation);
  const pages: AdminPage[] = [];
  if (owner || (!direct && (flags.manage || flags.editDetails || flags.setPostingPolicy || placeable)))
    pages.push("settings");
  if (
    actions.canInvite ||
    actions.canBan ||
    showHistoryVisibilityControl(actions, historyVisibilityOf(conversation))
  )
    pages.push("access");
  if (!direct && (flags.manage || leader)) pages.push("automations");
  // Everybody in the channel may see who from outside reads it
  if (channel && (leader || conversation.externalShared)) pages.push("guests");
  if (owner && !conversation.archived && !conversation.postingBlocked && conversation.forwarding === "selected")
    pages.push("export");
  return pages;
}

const ROWS = {
  settings: { icon: icons.settings, label: "Chat settings", second: "Name, topic and who may write" },
  access: { icon: icons.letIn, label: "Who can join", second: undefined },
  automations: { icon: icons.repeat, label: "Automations", second: undefined },
  guests: { icon: icons.guestLink, label: "People from outside", second: undefined },
  export: { icon: icons.share, label: "Export messages", second: "A copy that leaves the app" },
} as const;

export function ChatAdminRows({ conversation, role }: ChatAdminRowsProps) {
  const w = useWorkspace();
  const say = useMessage();
  const { nav, toggleFavorite } = useConnectNav(w.company, w.session?.user.id ?? "", w.foreground);
  const [about, setAbout] = useState(false);

  const type = channelType({
    kind: conversation.kind === "channel" ? "channel" : "group",
    public: conversation.public,
    postingPolicy: conversation.postingPolicy,
  });
  const manage = !!conversation.permissions?.manage;
  const place = placementOptions(
    nav,
    { kind: conversation.kind === "channel" ? "channel" : "group", spaceId: conversation.spaceId },
    { manage },
  );
  const category = nav.categories.find(({ id }) => id === conversation.categoryId);
  const favourite = nav.favorites.includes(conversation.id);
  const pages = adminPages(conversation, { role, companyRole: w.work?.me.role, placeable: place.placeable });
  const params = { id: conversation.id, company: w.company };
  const facts = [
    { name: "Topic", value: conversation.topic },
    { name: "Description", value: conversation.description },
    { name: "Kind", value: type ? `${CHANNEL_WORDS[type].label}. ${CHANNEL_WORDS[type].detail}.` : "" },
    { name: "Space", value: place.space ? [place.space.name, category?.name].filter(Boolean).join(" · ") : "" },
    {
      name: "Tags for topics",
      value: conversation.layout === "forum" ? (conversation.forumTags ?? []).join(", ") : "",
    },
  ].filter(({ value }) => !!value);

  return (
    <>
      <View style={styles.part}>
        <Card flush>
          <OnOff
            inCard
            label="Favourite"
            detail="It stands at the top of your chats"
            value={favourite}
            onChange={(on) => {
              toggleFavorite(conversation.id, on).catch((error: unknown) => say(failedMessage(error, "Not saved")));
            }}
          />
        </Card>
      </View>
      {type ? (
        <ToolRow
          icon={icons.info}
          label="About this channel"
          second={conversation.topic || CHANNEL_WORDS[type].label}
          onPress={() => setAbout(true)}
          testID="details-channel"
        />
      ) : null}
      {pages.map((name) => (
        <ToolRow
          key={name}
          {...ROWS[name]}
          onPress={() => router.push({ pathname: `/chat/${name}`, params } as Href)}
          testID={`details-${name}`}
        />
      ))}
      <Sheet open={about} title="About this channel" onClose={() => setAbout(false)}>
        <View style={styles.facts}>
          {facts.map(({ name, value }) => (
            <View key={name}>
              <Text style={styles.name}>{name}</Text>
              <Text style={styles.value}>{value}</Text>
            </View>
          ))}
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  part: { paddingVertical: space.md, paddingHorizontal: space.lg },
  facts: { paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.lg },
  name: { ...text.meta, color: color.sub },
  value: { ...text.body, color: color.ink },
});
