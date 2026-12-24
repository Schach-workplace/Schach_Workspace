import { StyleSheet, Text, useWindowDimensions } from "react-native";
import { color, space, text } from "../../ui/theme";

const DIGIT = 0.58; // average width of a character of an amount, as a part of the text size

type BigAmountProps = { value: string; small?: boolean; inCard?: boolean };

// The large amount at the top of an expense, a bank line and the sheets about them, and in the card on Finance.
export function BigAmount({ value, small = false, inCard = false }: BigAmountProps) {
  const { width } = useWindowDimensions();
  const style = inCard ? styles.inCard : small ? styles.small : styles.amount;
  const sides = 2 * (space.lg + (inCard ? space.lg : 0));
  const room = (width - sides) / (value.length * DIGIT * style.fontSize);
  return (
    <Text
      // An amount is one long word. It grows only as far as the page is wide, otherwise it breaks between two digits.
      // It stays the largest text of the page.
      maxFontSizeMultiplier={Math.max(room, 1)} // check-ui-ok
      style={style}
    >
      {value}
    </Text>
  );
}

const styles = StyleSheet.create({
  amount: { ...text.amount, color: color.ink },
  small: { ...text.amountSmall, color: color.ink },
  inCard: { ...text.reportNumber, color: color.ink },
});
