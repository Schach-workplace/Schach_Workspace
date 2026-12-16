// Connect 2.0 T021.02: the composer emoji picker set shared by web and native.
// Emoji are inserted as Unicode text, so every client (old builds included)
// shows them without a lookup table. Names are the accessible labels and the
// search terms; keep them short and unambiguous.

export interface PickerEmoji {
  emoji: string;
  name: string;
}

export interface PickerGroup {
  group: string;
  items: readonly PickerEmoji[];
}

export const COMPOSER_EMOJI: readonly PickerGroup[] = [
  {
    group: "Smileys",
    items: [
      { emoji: "😀", name: "Grinning face" },
      { emoji: "😄", name: "Smiling face with open mouth" },
      { emoji: "😂", name: "Face with tears of joy" },
      { emoji: "🙂", name: "Slightly smiling face" },
      { emoji: "😉", name: "Winking face" },
      { emoji: "😊", name: "Smiling face with smiling eyes" },
      { emoji: "😍", name: "Smiling face with heart eyes" },
      { emoji: "🤔", name: "Thinking face" },
      { emoji: "😮", name: "Face with open mouth" },
      { emoji: "😅", name: "Grinning face with sweat" },
      { emoji: "😢", name: "Crying face" },
      { emoji: "😴", name: "Sleeping face" },
      { emoji: "🙃", name: "Upside-down face" },
      { emoji: "😎", name: "Smiling face with sunglasses" },
      { emoji: "🥳", name: "Partying face" },
      { emoji: "😬", name: "Grimacing face" },
    ],
  },
  {
    group: "Gestures",
    items: [
      { emoji: "👍", name: "Thumbs up" },
      { emoji: "👎", name: "Thumbs down" },
      { emoji: "👏", name: "Clapping hands" },
      { emoji: "🙌", name: "Raising hands" },
      { emoji: "🙏", name: "Folded hands" },
      { emoji: "👋", name: "Waving hand" },
      { emoji: "👌", name: "OK hand" },
      { emoji: "✌️", name: "Victory hand" },
      { emoji: "💪", name: "Flexed biceps" },
      { emoji: "🤝", name: "Handshake" },
      { emoji: "👀", name: "Eyes" },
      { emoji: "🫡", name: "Saluting face" },
    ],
  },
  {
    group: "Work",
    items: [
      { emoji: "✅", name: "Check mark" },
      { emoji: "❌", name: "Cross mark" },
      { emoji: "⚠️", name: "Warning" },
      { emoji: "❓", name: "Question mark" },
      { emoji: "❗", name: "Exclamation mark" },
      { emoji: "📌", name: "Pushpin" },
      { emoji: "📎", name: "Paperclip" },
      { emoji: "📅", name: "Calendar" },
      { emoji: "⏰", name: "Alarm clock" },
      { emoji: "📝", name: "Memo" },
      { emoji: "📊", name: "Bar chart" },
      { emoji: "💡", name: "Light bulb" },
      { emoji: "🚀", name: "Rocket" },
      { emoji: "🔥", name: "Fire" },
      { emoji: "🎯", name: "Direct hit" },
      { emoji: "🐛", name: "Bug" },
    ],
  },
  {
    group: "Symbols",
    items: [
      { emoji: "❤️", name: "Red heart" },
      { emoji: "💯", name: "Hundred points" },
      { emoji: "🎉", name: "Party popper" },
      { emoji: "⭐", name: "Star" },
      { emoji: "✨", name: "Sparkles" },
      { emoji: "☕", name: "Hot beverage" },
      { emoji: "🌍", name: "Globe" },
      { emoji: "🔒", name: "Locked" },
    ],
  },
];

/** Emoji whose name contains the query (case-insensitive), in picker order. */
export function searchEmoji(query: string): PickerEmoji[] {
  const needle = query.trim().toLocaleLowerCase();
  const all = COMPOSER_EMOJI.flatMap((group) => group.items);
  return needle ? all.filter((item) => item.name.toLocaleLowerCase().includes(needle)) : all;
}

/** Accessible label for an emoji button. */
export function emojiLabel(item: PickerEmoji): string {
  return `Insert ${item.name} ${item.emoji}`;
}

/**
 * Roving focus in a picker grid: the next index for an arrow key, Home or
 * End, or null when the key is not a navigation key.
 */
export function emojiGridMove(index: number, count: number, columns: number, key: string): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return Math.min(count - 1, index + 1);
    case "ArrowLeft":
      return Math.max(0, index - 1);
    case "ArrowDown":
      return Math.min(count - 1, index + columns);
    case "ArrowUp":
      return Math.max(0, index - columns);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
