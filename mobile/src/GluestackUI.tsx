import { useEffect, useState, type ComponentPropsWithRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator as NativeSpinner,
  Animated,
  useColorScheme,
  Image as NativeImage,
  Pressable as NativePressable,
  Text as NativeText,
  TextInput as NativeTextInput,
  View as NativeView,
} from "react-native";
import { colors, darkColors } from "./mobileTheme";
import { ReducedMotionContext, ThemeContext, resolveColor, resolveStyle, usePalette } from "./design/theme";
import { createAlert } from "@gluestack-ui/core/alert/creator";
import { createAvatar } from "@gluestack-ui/core/avatar/creator";
import { createButton } from "@gluestack-ui/core/button/creator";
import { createCheckbox } from "@gluestack-ui/core/checkbox/creator";
import { createImage } from "@gluestack-ui/core/image/creator";
import { createInput } from "@gluestack-ui/core/input/creator";
import { createModal } from "@gluestack-ui/core/modal/creator";
import { OverlayProvider } from "@gluestack-ui/core/overlay/creator";
import { createPressable } from "@gluestack-ui/core/pressable/creator";
import { createProgress } from "@gluestack-ui/core/progress/creator";
import { createTextarea } from "@gluestack-ui/core/textarea/creator";
import { createToast } from "@gluestack-ui/core/toast/creator";
import { tva } from "@gluestack-ui/utils/nativewind-utils";

// Gluestack's copy-in Box and Text recipes retain the native style and ref APIs
// so layout measurement, text inheritance, and screen-specific styles still work.
const boxStyle = tva({
  variants: {
    layout: {
      row: "flex-row",
    },
  },
});
const textStyle = tva({
  variants: {
    tone: {
      muted: "text-workspace-muted",
    },
  },
});

export function Box({ className, layout, ...props }: ComponentPropsWithRef<typeof NativeView> & {
  className?: string;
  layout?: "row";
}) {
  const palette = usePalette();
  return <NativeView {...props} style={resolveStyle(props.style, palette)} className={boxStyle({ layout, class: className })} />;
}

export function Text({ className, tone, ...props }: ComponentPropsWithRef<typeof NativeText> & {
  className?: string;
  tone?: "muted";
}) {
  const palette = usePalette();
  return <NativeText {...props} style={[tone === "muted" && { color: palette.secondary }, resolveStyle(props.style, palette)]} className={textStyle({ tone, class: className })} />;
}

function Control({ style, ...props }: ComponentPropsWithRef<typeof NativePressable>) {
  const palette = usePalette();
  return <NativePressable {...props} style={
    typeof style === "function"
      ? state => resolveStyle(style(state), palette)
      : resolveStyle(style, palette)
  } />;
}

export const Pressable = createPressable({ Root: Control });
export const Button = createButton({
  Root: Control,
  Group: Box,
  Text,
  Icon: Box,
  Spinner: NativeSpinner,
});
export const Avatar = createAvatar({
  Root: Box,
  Badge: Box,
  Group: Box,
  Image: NativeImage,
  FallbackText: Text,
});
export const Alert = createAlert({ Root: Box, Text, Icon: Box });
export const Toast = createToast({ Root: Animated.View, Title: Text, Description: Text });
export const Progress = createProgress({ Root: Box, FilledTrack: Box });
export const Checkbox = createCheckbox({
  Root: Control,
  Group: Box,
  Icon: Box,
  Indicator: Box,
  Label: Text,
});
export const Dialog = createModal({
  Root: Box,
  Content: Box,
  CloseButton: Control,
  Header: Box,
  Footer: Box,
  Body: Box,
  Backdrop: Control,
});

export function ProgressBar({
  value,
  label,
  style,
  fillStyle,
}: {
  value: number;
  label?: string;
  style: ComponentPropsWithRef<typeof NativeView>["style"];
  fillStyle: ComponentPropsWithRef<typeof NativeView>["style"];
}) {
  return (
    <Progress
      value={value}
      accessibilityLabel={label}
      accessible={!!label}
      accessibilityElementsHidden={!label}
      importantForAccessibility={label ? "auto" : "no-hide-descendants"}
      style={style}
    >
      <Progress.FilledTrack style={fillStyle} />
    </Progress>
  );
}

const Input = createInput({ Root: Box, Input: NativeTextInput, Slot: Control, Icon: Box });
const Textarea = createTextarea({ Root: Box, Input: NativeTextInput });
const fieldLayout = { display: "contents" } as const;

export function TextInput({ multiline, editable, readOnly, accessibilityLabel, placeholder, ...props }:
  ComponentPropsWithoutRef<typeof NativeTextInput>) {
  const palette = usePalette();
  const field = {
    ...props,
    style: resolveStyle(props.style, palette),
    placeholderTextColor: resolveColor(props.placeholderTextColor ?? colors.secondary, palette),
    selectionColor: props.selectionColor ?? palette.focus,
    accessibilityLabel,
    "aria-label": props["aria-label"] ?? accessibilityLabel ?? placeholder ?? "Text field",
    placeholder,
  };
  // A layout-neutral root keeps the field itself in the existing row or card.
  if (multiline) {
    return (
      <Textarea style={fieldLayout} isReadOnly={readOnly || editable === false}>
        <Textarea.Input {...field} />
      </Textarea>
    );
  }
  return (
    <Input style={fieldLayout} isReadOnly={readOnly || editable === false}>
      <Input.Input {...field} editable={readOnly ? false : editable} />
    </Input>
  );
}

const GluestackImage = createImage({ Root: NativeImage });
export function Image({ alt, accessibilityLabel, ...props }: ComponentPropsWithoutRef<typeof NativeImage>) {
  const palette = usePalette();
  const description = alt ?? accessibilityLabel ?? "";
  return (
    <GluestackImage
      {...props}
      style={resolveStyle(props.style, palette)}
      accessible={props.accessible ?? !!description}
      accessibilityLabel={accessibilityLabel}
      alt={description}
    />
  );
}

export function Spinner(props: ComponentPropsWithRef<typeof NativeSpinner>) {
  const palette = usePalette();
  return <NativeSpinner accessibilityRole="progressbar" accessibilityLabel="Loading" {...props} color={resolveColor(props.color ?? colors.accent, palette)} />;
}

export function GluestackUIProvider({ children }: { children: ReactNode }) {
  const palette = useColorScheme() === "dark" ? darkColors : colors;
  const [reducedMotion, setReducedMotion] = useState(true);
  useEffect(() => {
    let initial = true;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", reduced => {
      initial = false;
      setReducedMotion(reduced);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(reduced => { if (initial) setReducedMotion(reduced); })
      .catch(() => {});
    return () => { initial = false; subscription.remove(); };
  }, []);
  return (
    <ThemeContext.Provider value={palette}>
      <ReducedMotionContext.Provider value={reducedMotion}>
        <OverlayProvider>{children}</OverlayProvider>
      </ReducedMotionContext.Provider>
    </ThemeContext.Provider>
  );
}
