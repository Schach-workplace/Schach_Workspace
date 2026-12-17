// Shared T050 attribution cases, run by web and mobile.
import type * as Attribution from "./attribution";

export function registerAttributionCases(it: any, expect: any, a: typeof Attribution) {
  it("labels automated messages and never a person's", () => {
    expect(a.automatedLabel(undefined)).toBe("");
    expect(a.automatedLabel(null)).toBe("");
    expect(a.automatedLabel({ workflowId: "wfl", workflowName: "Intake  bot\n" })).toBe("Automated · Intake bot");
    expect(a.attributedAuthor("Ann", undefined)).toBe("Ann");
    expect(a.attributedAuthor("Ann", { workflowId: "wfl", workflowName: "Intake" })).toBe("Ann (Automated · Intake)");
  });
  it("still says automated when the details are unreadable", () => {
    expect(a.automatedLabel({})).toBe("Automated");
    expect(a.automatedLabel({ workflowName: 7 })).toBe("Automated");
    expect(a.automatedLabel(true)).toBe("Automated");
  });
}
