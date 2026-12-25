type Picked = { fileName?: string | null; uri: string; type?: string | null };

const NUMBER_ONLY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.[a-z0-9]+)$/i;

/** The camera of the phone gives a long random number as the name. That tells nobody anything, so it becomes a word. */
export function photoName({ fileName, uri, type }: Picked): string {
  const word = type === "video" ? "Video" : "Photo";
  if (fileName) return fileName.replace(NUMBER_ONLY, (_all, ending: string) => word + ending.toLowerCase());
  if (type === "video") return "Video.mp4";
  return uri.toLowerCase().endsWith(".png") ? "Photo.png" : "Photo.jpg";
}
