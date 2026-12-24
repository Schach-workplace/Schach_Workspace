import { vi } from "vitest";
import { createElement, type ComponentType, type ReactNode } from "react";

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

// Screen tests supply their own native hosts. Keep those fixtures focused on
// screen behavior; GluestackUI.test.tsx renders the production components.
vi.mock("./GluestackUI", async () => {
  const native = await import("react-native");
  type Props = Record<string, unknown> & { children?: ReactNode };
  const host = (name: "View" | "Text" | "TextInput" | "Pressable" | "Image" | "ActivityIndicator" | "Modal") =>
    function TestNativeHost(props: Props) {
      return createElement(native[name] as ComponentType<Props>, props);
    };
  const Box = host("View");
  const Text = host("Text");
  const Pressable = host("Pressable");
  return {
    Box,
    Text,
    Pressable,
    TextInput: host("TextInput"),
    Image: host("Image"),
    Spinner: host("ActivityIndicator"),
    Button: Object.assign(
      ({ isDisabled, ...props }: Props) => Pressable({ disabled: isDisabled, ...props }),
      { Text },
    ),
    Avatar: Object.assign(Box.bind(null), {
      FallbackText: ({ children, ...props }: Props) => Text({
        ...props,
        children: String(children).split(" ").filter(Boolean).slice(0, 2)
          .map((name) => name[0]).join("").toUpperCase(),
      }),
    }),
    Alert: Object.assign(Box.bind(null), { Text }),
    Toast: Object.assign(
      (props: Props) => createElement(native.Animated.View as unknown as ComponentType<Props>, props),
      { Description: Text },
    ),
    ProgressBar: Box,
    Checkbox: Object.assign(
      ({ isChecked, isDisabled, onChange, ...props }: Props) => Pressable({
        accessibilityRole: "checkbox",
        disabled: isDisabled,
        onPress: () => (onChange as (checked: boolean) => void)?.(!isChecked),
        ...props,
      }),
      { Label: Text },
    ),
    Dialog: Object.assign(
      ({ isOpen, onClose, children }: Props) => host("Modal")({ visible: isOpen, onRequestClose: onClose, children }),
      { Backdrop: Pressable, Content: Box },
    ),
    GluestackUIProvider: ({ children }: Props) => children,
  };
});
