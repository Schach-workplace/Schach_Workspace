// U-KNOW-01: only numbered lines are steps, and no text is lost.
import { describe, expect, it } from "vitest";
import { firstLine, guideParts, stepsOf, stepWords } from "./guideSteps";

const step = (number: string, text: string) => ({ kind: "step", number, text });
const words = (text: string) => ({ kind: "text", text });

describe("guideParts", () => {
  it("finds the numbered lines, with a full stop or a bracket", () => {
    expect(guideParts("1. Look at the drawing.\n2) Check the props.\r\n 10. Sign.")).toEqual([
      step("1", "Look at the drawing."),
      step("2", "Check the props."),
      step("10", "Sign."),
    ]);
  });

  it("keeps the text before, between and after the steps in its order", () => {
    expect(guideParts("Before the pour.\nTake a helmet.\n\n1. Look.\n\nThen wait.\n2. Sign.\nThank you.")).toEqual([
      words("Before the pour.\nTake a helmet."),
      step("1", "Look."),
      words("Then wait."),
      step("2", "Sign."),
      words("Thank you."),
    ]);
  });

  it("adds an indented line to the step above it", () => {
    expect(guideParts("1. Take four photos,\n   one from each side.\n2. Sign.")).toEqual([
      step("1", "Take four photos, one from each side."),
      step("2", "Sign."),
    ]);
  });

  it("does not take other numbers for steps", () => {
    const text = "1.5 m of space is needed.\n4 props stand here.\n2026. A good year.\n3.\n- 1. A point";
    expect(guideParts(text)).toEqual([words(text)]);
  });

  it("loses no word", () => {
    const body = "Start\n\n1. One\n   more\n2) Two\n\n\n  Indented\nEnd 3. here";
    const shown = guideParts(body).map((part) => (part.kind === "step" ? `${part.number} ${part.text}` : part.text));
    const plain = (text: string) => text.replace(/(\d)[.)] /g, "$1 ").split(/\s+/).filter(Boolean);
    expect(plain(shown.join("\n"))).toEqual(plain(body));
  });

  it("shows nothing for an empty text", () => {
    expect(guideParts(" \n\n")).toEqual([]);
  });
});

it("counts only the steps", () => {
  const steps = stepsOf(guideParts("Intro\n1. One\nMore\n2. Two"));
  expect(steps.map(({ text }) => text)).toEqual(["One", "Two"]);
  expect([stepWords(1), stepWords(6)]).toEqual(["1 step", "6 steps"]);
});

it("gives the first line that has words", () => {
  expect(firstLine("\n\n  Welcome.  \nGet your badge.")).toBe("Welcome.");
});
