// M11-T28.2 (D-KNOW-02): the server saves a guide as one long text. Lines that start with a number are its steps,
// everything else stays a paragraph.

export type GuidePart =
  | { kind: "step"; number: string; text: string } // the number as it was written
  | { kind: "text"; text: string };
export type GuideStep = Extract<GuidePart, { kind: "step" }>;

// "1. Text" and "1) Text". Not "1.5 m of space" and not "2026. Text"
const STEP = /^\s*(\d{1,3})[.)]\s+(\S.*)$/;

/** The whole text in its order. Only empty lines go away. */
export function guideParts(body: string): GuidePart[] {
  const parts: GuidePart[] = [];
  let grows = false; // no empty line since the last part
  for (const line of body.split(/\r\n|\r|\n/)) {
    if (!line.trim()) {
      grows = false;
      continue;
    }
    const step = STEP.exec(line);
    const last = parts.at(-1);
    if (step) parts.push({ kind: "step", number: step[1], text: step[2].trimEnd() });
    // An indented line goes on with the step above it
    else if (grows && last?.kind === "step" && /^\s/.test(line)) last.text += ` ${line.trim()}`;
    else if (grows && last?.kind === "text") last.text += `\n${line.trimEnd()}`;
    else parts.push({ kind: "text", text: line.trimEnd() });
    grows = true;
  }
  return parts;
}

export const stepsOf = (parts: readonly GuidePart[]): GuideStep[] => parts.filter((part) => part.kind === "step");

export const stepWords = (count: number) => (count === 1 ? "1 step" : `${count} steps`);

export const firstLine = (body: string) => body.trim().split(/[\r\n]/, 1)[0].trim();
