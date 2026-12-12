import { Action } from "./ConnectUI";

/** Drop-in for React Native's Button, which iOS draws as bare text. Renders
 * the shared Action so every control looks like a button on both platforms. */
export function Button({
  title,
  onPress,
  disabled,
  color,
  accessibilityLabel,
  accessibilityState,
}: {
  title: string;
  onPress?: () => void;
  disabled?: boolean;
  color?: string;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean; disabled?: boolean };
}) {
  return (
    <Action
      title={title}
      disabled={disabled || accessibilityState?.disabled}
      primary={!!color}
      accessibilityLabel={accessibilityLabel}
      selected={!!accessibilityState?.selected}
      onPress={() => onPress?.()}
    />
  );
}
