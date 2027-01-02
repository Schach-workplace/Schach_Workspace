import { galleryColumns } from '../../../shared/communication/callLayout';

/** What a recording shows at one moment. Nobody is left out without a word: who has no place counts in `more`. */
export interface RecordedPerson {
  identity: string;
  name: string;
  /** The camera is on. */
  video: boolean;
  microphone: boolean;
  speaking: boolean;
  /** Last time this person spoke, in milliseconds; 0 for never. */
  spokeAt: number;
  /** When this person shared the screen, in milliseconds; 0 for no shared screen. */
  sharedAt: number;
}

export const GALLERY_PLACES = 16;
export const SIDE_PLACES = 4;

export function recordingView(people: readonly RecordedPerson[], width = 1280, height = 720) {
  // The newest shared screen is the one that people look at.
  const sharing = people.reduce<RecordedPerson | undefined>((last, p) => (p.sharedAt > (last?.sharedAt ?? 0) ? p : last), undefined);
  const places = sharing ? SIDE_PLACES : GALLERY_PLACES;
  let shown = [...people];
  if (people.length > places) {
    // One place tells how many more there are. Cameras go first, then who spoke last. The order on the picture stays.
    const first = people
      .map((person, at) => ({ person, at }))
      .sort((a, b) => Number(b.person.video) - Number(a.person.video) || b.person.spokeAt - a.person.spokeAt || a.at - b.at)
      .slice(0, places - 1);
    const kept = new Set(first.map(({ person }) => person));
    shown = people.filter((person) => kept.has(person));
  }
  const more = people.length - shown.length;
  const tiles = shown.length + (more ? 1 : 0);
  const columns = sharing ? 1 : galleryColumns(tiles, width, height);
  return { sharing, shown, more, columns, rows: Math.max(1, sharing ? SIDE_PLACES : Math.ceil(tiles / columns)) };
}
