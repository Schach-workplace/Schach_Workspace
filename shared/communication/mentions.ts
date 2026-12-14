type Participant = { userId: string; active?: boolean };
type MentionQuery = { start: number; end: number; query: string };

export function readMentionQuery(body: string, caret: number): MentionQuery | null {
  if (caret <= 0 || caret > body.length) return null;
  const start = body.lastIndexOf("@", caret - 1);
  if (start < 0 || (start > 0 && !/\s/u.test(body[start - 1]))) return null;
  const query = body.slice(start + 1, caret);
  if (query.length > 80 || /[\r\n]/u.test(query) || /^\s/u.test(query)) return null;
  return { start, end: caret, query };
}

export function suggestedMentions(
  query: MentionQuery | null,
  members: readonly Participant[],
  names: Record<string, string>,
  actorId: string,
  selected: readonly string[],
) {
  if (!query) return [];
  const matching = query.query.toLocaleLowerCase();
  return members.flatMap(({ userId, active }) => {
    const name = names[userId];
    if (!active || userId === actorId || !name || !name.toLocaleLowerCase().includes(matching))
      return [];
    if (selected.includes(userId) && matching.trimEnd() === name.toLocaleLowerCase() && matching.endsWith(" "))
      return [];
    return [{ id: userId, name }];
  }).slice(0, 5);
}

export function insertMention(body: string, query: MentionQuery, name: string) {
  const token = "@" + name;
  const before = body.slice(0, query.start) + token + " ";
  return { body: before + body.slice(query.end).replace(/^ /u, ""), caret: before.length };
}

export function editedMentions(
  before: string,
  after: string,
  mentionIds: readonly string[],
  names: Record<string, string>,
) {
  return mentionIds.filter((id) => {
    const name = names[id];
    return !name || !hasMention(before, name) || hasMention(after, name);
  });
}

export function editedMentionAll(before: string, after: string, mentionAll: boolean) {
  return mentionAll && (!hasMention(before, "everyone") || hasMention(after, "everyone"));
}

function hasMention(body: string, name: string) {
  const token = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?:^|\\s)@" + token + "(?![\\p{L}\\p{N}_])", "u").test(body);
}
