// The colours that a category can have (GAPS.md, CategoryForm). They are data of the company, saved by the server, and
// not colours of the app. The first seven are the ones the server gives to a new company (backend/platform/finance.go).
export const categoryColours: readonly { hex: string; name: string }[] = [
  { hex: "#F97316", name: "Orange" },
  { hex: "#6366F1", name: "Indigo" },
  { hex: "#3B82F6", name: "Blue" },
  { hex: "#14B8A6", name: "Teal" },
  { hex: "#A855F7", name: "Purple" },
  { hex: "#16A34A", name: "Green" },
  { hex: "#64748B", name: "Grey" },
  { hex: "#DC2626", name: "Red" },
];

const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/** The eight colours, and before them the present one when it is another one: it was typed on the web or before. */
export const coloursFor = (now: string | undefined) =>
  !now || categoryColours.some(({ hex }) => same(hex, now))
    ? categoryColours
    : [{ hex: now, name: "Colour now" }, ...categoryColours];

export const isColour = same;
