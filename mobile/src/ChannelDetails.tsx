// T019: favorite, channel type, placement, topic, description, icon and
// posting policy in the conversation details sheet. Editing is offered only
// when the server's room permissions say so; the server checks every change
// again (and bumps the room version, so other devices re-snapshot).
import { useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import { useWorkspace, type Conversation } from "./Workspace";
import { colors } from "./mobileTheme";
import { connectStyle } from "./ConnectPresentation";
import { useConnectNav } from "./navStore";
import {
  CHANNEL_TYPE_LABELS,
  channelType,
  placementOptions,
  type NavRoom,
} from "../../shared/communication/spaces";
import { parseTagText } from "../../shared/communication/threads";
import { RetentionNotice } from "./RetentionNotice";

export default function ChannelDetails({
  conversation,
  onChanged,
}: {
  conversation: Conversation;
  onChanged: () => Promise<void>;
}) {
  const w = useWorkspace();
  const nav = useConnectNav(w.company, w.session?.user.id ?? "", w.foreground);
  const [topic, setTopic] = useState(conversation.topic ?? "");
  const [description, setDescription] = useState(conversation.description ?? "");
  const [icon, setIcon] = useState(conversation.icon ?? "");
  const [tagText, setTagText] = useState((conversation.forumTags ?? []).join(", "));
  const forum = conversation.layout === "forum";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const favorite = nav.nav.favorites.includes(conversation.id);
  const channel = conversation.kind === "channel";
  const type = channel ? channelType(conversation as Conversation & NavRoom) : null;
  const permissions = conversation.permissions;
  const canEdit = channel && !!permissions?.editDetails;
  const canPolicy = channel && !!permissions?.setPostingPolicy;
  const category = nav.nav.categories.find((c) => c.id === conversation.categoryId);
  // Moving between spaces and categories: the shared helper offers what the
  // snapshot allows; the server decides.
  const {
    placeable,
    space,
    spaces: targets,
    categories: categoryChoices,
  } = placementOptions(nav.nav, conversation as Conversation & NavRoom, permissions);
  async function save(body: Record<string, unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setSaved("");
    try {
      await client.request(
        `/companies/${w.company}/conversations/${conversation.id}`,
        "PATCH",
        { expectedVersion: conversation.version, ...body },
      );
      setSaved(message);
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function toggleFavorite() {
    setError("");
    try {
      await nav.toggleFavorite(conversation.id, !favorite);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Box style={connectStyle.sheetSection}>
      <Action
        title={favorite ? "Remove from favorites" : "Add to favorites"}
        selected={favorite}
        onPress={() => void toggleFavorite()}
      />
      {type && (
        <Text style={ui.subtitle}>{CHANNEL_TYPE_LABELS[type]}</Text>
      )}
      {space && (
        <Text style={ui.subtitle}>
          {`In ${space.name}${category ? ` · ${category.name}` : ""}`}
        </Text>
      )}
      {canEdit ? (
        <Box style={connectStyle.field}>
          <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Channel details</Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Channel topic"
            placeholder="Topic"
            maxLength={250}
            style={[ui.input, connectStyle.search]}
            editable={!busy}
            value={topic}
            onChangeText={(v: string) => setTopic(v.replace(/[\r\n]+/g, " "))}
          />
          <TextInput
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Channel description"
            placeholder="Description"
            multiline
            maxLength={1000}
            style={[ui.input, connectStyle.search]}
            editable={!busy}
            value={description}
            onChangeText={setDescription}
          />
          <TextInput
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Channel icon"
            placeholder="Icon (one emoji)"
            maxLength={12}
            style={[ui.input, connectStyle.search]}
            editable={!busy}
            value={icon}
            onChangeText={(v: string) => setIcon(v.trim())}
          />
          <Action
            title="Save details"
            busy={busy}
            onPress={() => void save({ topic, description, icon }, "Details saved.")}
          />
        </Box>
      ) : (
        channel && (
          <>
            {!!conversation.topic && <Text style={ui.body}>{conversation.topic}</Text>}
            {!!conversation.description && (
              <Text style={ui.subtitle}>{conversation.description}</Text>
            )}
          </>
        )
      )}
      {canPolicy && (
        <Action
          title={
            conversation.postingPolicy === "announcement"
              ? "Let every member post"
              : "Make announcement channel"
          }
          disabled={busy}
          onPress={() =>
            void save(
              {
                postingPolicy:
                  conversation.postingPolicy === "announcement" ? "open" : "announcement",
              },
              "Posting policy saved.",
            )
          }
        />
      )}
      {/* T022.03: forum layout and the tags its topics may use. */}
      {canEdit && (
        <Box style={connectStyle.field}>
          <Action
            title={forum ? "Turn forum back into chat" : "Make forum channel"}
            disabled={busy}
            onPress={() =>
              void save(
                { layout: forum ? "chat" : "forum" },
                forum ? "The channel is a chat again." : "The channel is now a forum.",
              )
            }
          />
          {forum && (
            <>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Topic tags (comma-separated)"
                placeholder="Topic tags, e.g. question, bug"
                maxLength={600}
                style={[ui.input, connectStyle.search]}
                editable={!busy}
                value={tagText}
                onChangeText={setTagText}
              />
              <Action
                title="Save topic tags"
                busy={busy}
                onPress={() => {
                  const parsed = parseTagText(tagText);
                  if (parsed.error) setError(parsed.error);
                  else void save({ forumTags: parsed.tags }, "Topic tags saved.");
                }}
              />
            </>
          )}
        </Box>
      )}
      {!canEdit && forum && (conversation.forumTags ?? []).length > 0 && (
        <Text style={ui.subtitle}>Topic tags: {(conversation.forumTags ?? []).join(", ")}</Text>
      )}
      {placeable && targets.length > 0 && (
        <Box style={connectStyle.field}>
          <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Space</Text>
          <Action
            title="No space (company channels)"
            selected={!conversation.spaceId}
            disabled={busy || !conversation.spaceId}
            onPress={() => void save({ spaceId: "" }, "Channel moved.")}
          />
          {targets.map((s) => (
            <Action
              key={s.id}
              title={`Move to ${s.name}`}
              selected={conversation.spaceId === s.id}
              disabled={busy || conversation.spaceId === s.id}
              onPress={() => void save({ spaceId: s.id }, "Channel moved.")}
            />
          ))}
        </Box>
      )}
      {placeable && space?.canManage && (
        <Box style={connectStyle.field}>
          <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Category</Text>
          <Action
            title="Uncategorized"
            selected={!conversation.categoryId}
            disabled={busy || !conversation.categoryId}
            onPress={() => void save({ categoryId: "" }, "Channel moved.")}
          />
          {categoryChoices.map((c) => (
            <Action
              key={c.id}
              title={`Move to category ${c.name}`}
              selected={conversation.categoryId === c.id}
              disabled={busy || conversation.categoryId === c.id}
              onPress={() => void save({ categoryId: c.id }, "Channel moved.")}
            />
          ))}
        </Box>
      )}
      <RetentionNotice company={w.company} conversationId={conversation.id} />
      {!!saved && (
        <Text style={ui.subtitle} accessibilityLiveRegion="polite">{saved}</Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={ui.error}>
          {error}
        </Text>
      )}
    </Box>
  );
}
