// Match validateTaskWithGraph. Only titles are measured in Unicode code points.
const encodedLength = (text: string) => new TextEncoder().encode(text).length;

export function taskTitleError(title: string) {
  if (!title.trim()) return "Enter a task title to continue.";
  return Array.from(title.trim()).length > 240 ? "Use at most 240 characters for the task title." : "";
}

export function outcomeHint(description: string) {
  const remaining = 20000 - encodedLength(description);
  return remaining < 0
    ? `Outcome exceeds the 20,000 UTF-8 byte limit by ${-remaining} bytes.`
    : `${remaining.toLocaleString("en-US")} UTF-8 bytes remaining.`;
}

export function taskTags(input: string) {
  return [...new Set(input.split(",").map((tag) => tag.trim()).filter(Boolean))];
}

export function taskEffort(input: string | number) {
  const text = String(input).trim().replace(",", ".");
  if (text === "") return 0;
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
}

export function pendingChecklistError(text: string, count: number) {
  if (!text.trim()) return "";
  if (count >= 100) return "Remove an item or clear the unfinished item. A checklist can have up to 100 items.";
  if (encodedLength(text.trim()) > 500) return "Shorten the new checklist item to 500 UTF-8 bytes.";
  return "Add or clear the unfinished checklist item.";
}

export function canAddChecklistItem(text: string, count: number) {
  return count < 100 && !!text.trim() && encodedLength(text.trim()) <= 500;
}

export type HourInputs = Record<string, string>;

export function effortSplit(total: string | number, owner: string, collaborators: string[], inputs: HourInputs = {}) {
  const hours = taskEffort(total);
  const ids = collaborators.filter(id => id !== owner);
  const entries = ids.map(id => [id, taskEffort(inputs[id] ?? "")] as const);
  const assigned = entries.reduce((sum, [, value]) => sum + value, 0);
  const error = entries.some(([, value]) => !Number.isFinite(value) || value < 0)
    ? "Enter valid hours for each collaborator."
    : assigned > hours + 1e-9 ? "Collaborator hours exceed the estimated effort." : "";
  return {
    ids,
    error,
    ownerHours: Math.max(0, Math.round((hours - assigned) * 1e6) / 1e6),
    collaboratorHours: Object.fromEntries(entries.filter(([, value]) => value > 0)),
  };
}

export function hourInputs(hours?: Record<string, number>): HourInputs {
  return Object.fromEntries(Object.entries(hours ?? {}).map(([id, value]) => [id, String(value)]));
}

export function taskFieldsError(fields: {
  description?: string;
  estimatedHours?: number;
  tags?: string[];
  checklist?: { text: string }[];
}) {
  const { description, estimatedHours, tags, checklist } = fields;
  if (description && encodedLength(description) > 20000) return outcomeHint(description);
  if (estimatedHours !== undefined &&
    (!Number.isFinite(estimatedHours) || estimatedHours < 0 || estimatedHours > 100000))
    return "Enter estimated effort from 0 to 100,000 hours.";
  if (tags && (tags.length > 30 || tags.some((tag) => !tag || encodedLength(tag) > 60)))
    return "Use up to 30 tags of at most 60 UTF-8 bytes each.";
  if (checklist && checklist.length > 100) return "A checklist can have up to 100 items.";
  if (checklist?.some(({ text }) => !text.trim() || encodedLength(text.trim()) > 500))
    return "Each acceptance criterion needs text and must fit within 500 UTF-8 bytes.";
  return "";
}
