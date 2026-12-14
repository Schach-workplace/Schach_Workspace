type ConversationIdentity = {
  kind: string;
  title: string;
  peerId?: string;
  peerName?: string;
};
type NamedPerson = { id: string; name: string };

export function conversationDisplayName(
  conversation: ConversationIdentity,
  people: readonly NamedPerson[],
  fallbackPeerId?: string,
) {
  if (conversation.kind !== "dm") return conversation.title;
  return (
    conversation.peerName ||
    people.find(person => person.id === (conversation.peerId ?? fallbackPeerId))?.name ||
    "Direct message"
  );
}

export function conversationParticipantNames(
  conversation: ConversationIdentity | null | undefined,
  people: readonly NamedPerson[],
  members: readonly { userId: string; displayName?: string }[] = [],
) {
  const names = Object.fromEntries(people.map(person => [person.id, person.name]));
  for (const { userId, displayName } of members) {
    if (displayName) names[userId] = displayName;
  }
  if (conversation?.kind === "dm" && conversation.peerId && conversation.peerName)
    names[conversation.peerId] = conversation.peerName;
  return names;
}
