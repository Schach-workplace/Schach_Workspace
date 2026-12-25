import { vi } from "vitest";
import { createElement } from "react";

// Existing unit fixtures model a custom native build. Expo Go tests override
// this SDK runtime probe explicitly; no application feature flag is mocked.
vi.mock("expo", () => ({ isRunningInExpoGo: () => false }));
// Vitest runs in Node or a DOM environment. Metro owns native Flow transforms.
vi.mock("react-native", () => vi.importActual("react-native-web"));

// The picture part is native. Tests that look at a picture bring their own.
vi.mock("expo-image", () => ({
  Image: ({ accessibilityLabel }: { accessibilityLabel?: string }) =>
    createElement("img", { "aria-label": accessibilityLabel }),
}));
