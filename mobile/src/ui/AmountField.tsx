import { useState, type Ref } from "react";
import { StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { FINANCE_CURRENCIES, formatExactMoney } from "../../../shared/finance/money";
import { FieldFrame, fieldEdge, spokenField } from "./Field";
import { icons } from "./icons";
import { border, color, keepsSize, radius,size, space, stroke, text } from "./theme";

// Digits, one point, at most two digits after it. Money is text here and never a floating point number.
export function cleanAmount(typed: string): string {
  let value = typed
    .replace(/[\u0966-\u096F]/g, (digit) => String(digit.charCodeAt(0) - 0x966)) // Hindi and Marathi digits
    .replace(/^[^\d.]*[\p{L}\p{M}]\.?/u, ""); // the point of "Rs. 500" is not part of the number
  // The number keys of some phones have a comma where others have a point
  if (!value.includes(".") && /^[^,]*,\d{0,2}$/.test(value)) value = value.replace(",", ".");
  value = value.replace(/[^\d.]/g, "");
  if (!value) return "";
  const [whole = "", ...rest] = value.split(".");
  const major = whole.replace(/^0+(?=\d)/, "") || "0";
  return rest.length ? `${major}.${rest.join("").slice(0, 2)}` : major;
}

// "12500.5" is shown as "12,500.50", in lakh and crore groups for rupees.
export function groupAmount(value: string, currency: string): string {
  if (!/^\d+(\.\d{0,2})?$/.test(value)) return value;
  const [major = "", minor = ""] = value.split(".");
  return formatExactMoney(major + minor.padEnd(2, "0"), currency === "INR" ? "INR" : "USD").replace(/^\D+/, "");
}

const sign = (currency: string) =>
  (FINANCE_CURRENCIES as readonly string[]).includes(currency)
    ? formatExactMoney("0", currency).replace(/[\d.]+$/, "").trim()
    : currency;

export type AmountFieldProps = {
  label: string; // "Amount in rupees"
  required?: boolean;
  currency: string; // currency of the company: "INR"
  value: string; // "12500.50": digits with at most two decimals, or ""
  onChange: (value: string) => void;
  help?: string;
  error?: string;
  placeholder?: string;
  ref?: Ref<TextInputInstance>;
};

// Money in the company currency. Grouped when it is ready, plain digits while somebody types,
// so that the cursor does not jump.
export function AmountField({
  label,
  required,
  currency,
  value,
  onChange,
  help,
  error,
  placeholder = "0.00",
  ref,
}: AmountFieldProps) {
  const [focused, setFocused] = useState(false);
  // What was typed. It can end with a point, which is never given to the caller
  const [draft, setDraft] = useState("");
  const whole = (typed: string) => typed.replace(/\.$/, "");
  const Rupee = icons.amount;
  const money = currency === "INR" ? "rupees" : currency;
  return (
    <FieldFrame label={label} required={required} help={help} error={error}>
      <View style={[styles.box, { borderColor: fieldEdge(error, focused) }]}>
        {currency === "INR" ? (
          <Rupee size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} style={keepsSize} />
        ) : (
          <Text style={styles.sign}>{sign(currency)}</Text>
        )}
        <TextInput
          ref={ref}
          value={focused ? (whole(draft) === value ? draft : value) : groupAmount(value, currency)}
          onChangeText={(typed) => {
            const next = cleanAmount(typed);
            setDraft(next);
            onChange(whole(next));
          }}
          onFocus={() => {
            setDraft(value);
            setFocused(true);
          }}
          onBlur={() => setFocused(false)}
          inputMode="decimal"
          autoComplete="off"
          autoCorrect={false}
          placeholder={placeholder}
          placeholderTextColor={color.sub}
          accessibilityLabel={spokenField(
            label,
            !label.toLowerCase().includes(money.toLowerCase()) && `in ${money}`,
            required && "required",
            error,
          )}
          accessibilityHint={help}
          style={styles.input}
        />
      </View>
    </FieldFrame>
  );
}

const styles = StyleSheet.create({
  box: {
    minHeight: size.field,
    borderWidth: border.control,
    borderRadius: radius.field,
    backgroundColor: color.card,
    paddingHorizontal: space.wide,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  sign: { ...text.value, color: color.sub },
  input: {
    ...text.tabTitle, // 24 / 800 in the design
    color: color.ink,
    flex: 1,
    minWidth: 0,
    minHeight: size.field - 2 * border.control,
    paddingVertical: space.xs,
    paddingHorizontal: 0,
  },
});
