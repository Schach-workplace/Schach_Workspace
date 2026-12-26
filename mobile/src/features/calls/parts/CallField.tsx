// A field on a page of a call, when the text is kept outside that page: see useOwnText.ts.
import { Field, type FieldProps } from "../../../ui/Field";
import { useOwnText } from "../../../ui/useOwnText";

export function CallField({ value = "", onChangeText, ...field }: FieldProps) {
  return <Field {...field} {...useOwnText(value, onChangeText)} />;
}
