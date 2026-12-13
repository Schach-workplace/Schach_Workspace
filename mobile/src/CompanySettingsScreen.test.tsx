// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import CompanySettingsScreen from "./CompanySettingsScreen";

const fixture = vi.hoisted(() => ({
  request: vi.fn(async () => ({})),
  refresh: vi.fn(async () => {}),
  reloadSession: vi.fn(async () => {}),
  pick: vi.fn(),
  upload: vi.fn(async () => {}),
  role: "founder",
  platformAdmin: false,
}));
vi.mock("expo-router", () => ({ router: { back: vi.fn() } }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: fixture.pick }));
vi.mock("expo-file-system", () => ({
  File: class {},
  Paths: { cache: { uri: "cache/" } },
}));
vi.mock("./confirmAction", () => ({ confirmAction: vi.fn(async () => true) }));
vi.mock("./capture", () => ({
  companyFileIntent: (_origin: string, companyId: string) => ({ companyId }),
  authorizeCompanyLogoFile: vi.fn(async () => {}),
}));
vi.mock("./client", () => ({
  client: {
    endpoint: "http://qa.invalid",
    userId: "qa",
    generation: 1,
    request: fixture.request,
    appendFile: fixture.upload,
  },
}));
vi.mock("./Workspace", () => ({
  Page: ({ children }: any) => createElement("main", {}, children),
  useWorkspace: () => ({
    company: "company",
    foreground: true,
    policyEpoch: 1,
    session: {
      user: { id: "qa", isPlatformAdmin: fixture.platformAdmin },
      companies: [{ id: "company", name: "QA company" }],
    },
    work: {
      company: {
        id: "company",
        name: "QA company",
        slug: "qa-company",
        industry: "Engineering",
        currency: "INR",
        timezone: "Asia/Kolkata",
        color: "#F97316",
        fiscalYearStartMonth: 4,
      },
      budgets: [{ id: "budget" }],
      expenses: [],
      people: [],
      me: { role: fixture.role },
    },
    reloadSession: fixture.reloadSession,
    refresh: fixture.refresh,
    switchCompany: vi.fn(),
  }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, disabled, onPress }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
  Sheet: ({ title, children }: any) =>
    createElement("section", { "aria-label": title }, children),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (style: unknown) => style },
  Text: ({ children }: any) => createElement("span", {}, children),
  View: ({ children }: any) => createElement("div", {}, children),
  Pressable: ({ children, onPress }: any) =>
    createElement("button", { onClick: onPress }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onInput: (event: any) => onChangeText(event.target.value),
    }),
}));

it("uses the existing company settings and logo API, with finance locks and administrator-only writes", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  const render = () => act(async () => root.render(<CompanySettingsScreen />));
  const button = (label: string) =>
    [...node.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    );
  try {
    fixture.role = "viewer";
    await render();
    expect(node.textContent).toContain("qa-company");
    expect(node.textContent).toContain("April");
    expect(button("Edit details")).toBeUndefined();
    expect(button("Upload logo")).toBeUndefined();
    expect(button("Process now")).toBeUndefined();

    fixture.role = "founder";
    await render();
    await act(async () => button("Edit details")!.click());
    expect(node.textContent).toContain(
      "Currency and financial year are locked",
    );
    const industry = node.querySelector<HTMLInputElement>(
      'input[aria-label="Industry"]',
    )!;
    await act(async () => {
      industry.value = "Manufacturing";
      industry.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Save company details")!.click());
    expect(fixture.request).toHaveBeenCalledWith(
      "/companies/company",
      "PATCH",
      { industry: "Manufacturing" },
    );
    expect(fixture.reloadSession).toHaveBeenCalledOnce();

    const logo = new Blob(["fictional test logo"], { type: "image/png" });
    fixture.pick.mockResolvedValueOnce({
      canceled: false,
      assets: [{ name: "qa.png", file: logo }],
    });
    await act(async () => button("Upload logo")!.click());
    expect(fixture.upload).toHaveBeenCalledWith(
      "/companies/company/logo",
      logo,
      "qa.png",
      "PUT",
    );
    expect(node.textContent).toContain("Company logo saved.");
  } finally {
    await act(async () => root.unmount());
  }
});
