import { icons, type AppIcon } from "../../../ui/icons";

export type TileId = "photos" | "camera" | "file" | "voice" | "schedule" | "task" | "meeting" | "poll" | "bold";
export type Tile = { id: TileId; word: string; icon: AppIcon };

const TILES: readonly Tile[] = [
  { id: "photos", word: "Photos", icon: icons.picture },
  { id: "camera", word: "Camera", icon: icons.photo },
  { id: "file", word: "File", icon: icons.document },
  { id: "voice", word: "Voice note", icon: icons.micOn },
  { id: "schedule", word: "Schedule", icon: icons.sendLater },
  { id: "task", word: "Task", icon: icons.tasks },
  { id: "meeting", word: "Meeting", icon: icons.meetings },
  { id: "poll", word: "Poll", icon: icons.checklist },
  { id: "bold", word: "Bold text", icon: icons.bold },
];

/** What each tile does. A tile without the right, or without its page, is left out. */
export type TileActions = Partial<Record<TileId, () => void>>;

export const tilesFor = (actions: TileActions) => TILES.filter(({ id }) => !!actions[id]);
