// How a bank file looks: its first rows, and what is still missing before the server can read it. No look, no network.
import type { StatementMappingChoices } from "../../../../../shared/finance/assistanceIntent";

export type Delimiter = "comma" | "semicolon" | "tab";
const SIGN: Record<Delimiter, string> = { comma: ",", semicolon: ";", tab: "\t" };
export const MAX_COLUMNS = 32;

/** The first rows of a CSV file. A text in quotes can hold the separator and a new line. */
export function firstRows(text: string, delimiter: Delimiter, count: number): string[][] {
  const sign = SIGN[delimiter];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (row.some((one) => one.trim())) rows.push(row);
    row = [];
  };
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (let at = start; at < text.length && rows.length < count; at += 1) {
    const letter = text[at];
    if (quoted) {
      if (letter !== '"') cell += letter;
      else if (text[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (letter === '"' && !cell) quoted = true;
    else if (letter === sign) {
      row.push(cell);
      cell = "";
    } else if (letter === "\n") endRow();
    else if (letter !== "\r") cell += letter;
  }
  if (rows.length < count && (cell || row.length)) endRow();
  return rows;
}

/** The sign that cuts the first row into the most columns. "" when there is only one column. */
export function guessDelimiter(text: string): Delimiter | "" {
  let best: Delimiter | "" = "";
  let most = 1;
  for (const one of Object.keys(SIGN) as Delimiter[]) {
    const columns = firstRows(text, one, 1)[0]?.length ?? 0;
    if (columns > most) {
      most = columns;
      best = one;
    }
  }
  return best;
}

export type MappingKey = keyof StatementMappingChoices;
export interface MappingField {
  key: MappingKey;
  label: string;
  required: boolean;
  /** Without choices the person picks a column of the file. */
  choices?: readonly { id: string; label: string; detail?: string }[];
}

const FIELDS: readonly MappingField[] = [
  {
    key: "delimiter",
    label: "Sign between the columns",
    required: true,
    choices: [
      { id: "comma", label: "Comma" },
      { id: "semicolon", label: "Semicolon" },
      { id: "tab", label: "Tab" },
    ],
  },
  {
    key: "headerRow",
    label: "First row has the names",
    required: true,
    choices: [
      { id: "yes", label: "Yes", detail: "The first row is not a payment" },
      { id: "no", label: "No", detail: "The first row is a payment" },
    ],
  },
  { key: "dateColumn", label: "Column with the date", required: true },
  {
    key: "dateFormat",
    label: "How dates are written",
    required: true,
    choices: [
      { id: "DD/MM/YYYY", label: "Day/month/year", detail: "24/12/2026" },
      { id: "MM/DD/YYYY", label: "Month/day/year", detail: "12/24/2026" },
      { id: "YYYY-MM-DD", label: "Year-month-day", detail: "2026-12-24" },
    ],
  },
  {
    key: "amountMode",
    label: "How amounts are written",
    required: true,
    choices: [
      { id: "signed", label: "One column", detail: "Money out has a minus" },
      { id: "debit_credit", label: "Two columns", detail: "One for money out, one for money in" },
    ],
  },
  { key: "signedAmountColumn", label: "Column with the amount", required: true },
  { key: "debitColumn", label: "Column with money out", required: true },
  { key: "creditColumn", label: "Column with money in", required: true },
  {
    key: "decimalSeparator",
    label: "Sign before the last two digits",
    required: true,
    choices: [
      { id: "dot", label: "Dot", detail: "1250.50" },
      { id: "comma", label: "Comma", detail: "1250,50" },
    ],
  },
  {
    key: "groupingSeparator",
    label: "Sign in large amounts",
    required: true,
    choices: [
      { id: "none", label: "None", detail: "12500" },
      { id: "comma", label: "Comma", detail: "12,500" },
      { id: "dot", label: "Dot", detail: "12.500" },
      { id: "space", label: "Space", detail: "12 500" },
    ],
  },
  { key: "descriptionColumn", label: "Column with the text", required: false },
  { key: "referenceColumn", label: "Column with the reference", required: false },
  { key: "currencyColumn", label: "Column with the currency", required: false },
];

/** Only the fields that fit to how the amounts are written. */
export const mappingFields = ({ amountMode }: Pick<StatementMappingChoices, "amountMode">): MappingField[] =>
  FIELDS.filter(({ key }) =>
    key === "signedAmountColumn"
      ? amountMode === "signed"
      : key === "debitColumn" || key === "creditColumn"
        ? amountMode === "debit_credit"
        : true,
  );

/** What is missing or wrong, by field. The server has the same rules. */
export function mappingProblems(choices: StatementMappingChoices, columns = MAX_COLUMNS): Partial<Record<MappingKey, string>> {
  const problems: Partial<Record<MappingKey, string>> = {};
  const usedBy = new Map<string, string>();
  for (const { key, label, required, choices: fixed } of mappingFields(choices)) {
    const value = choices[key];
    if (!value) {
      if (required) problems[key] = fixed ? "Choose one." : "Choose a column.";
    } else if (!fixed) {
      const before = usedBy.get(value);
      if (Number(value) > columns) problems[key] = `The file has only ${columns} columns. Choose another one.`;
      else if (before) problems[key] = `This column is chosen twice, also for: ${before}.`;
      else usedBy.set(value, label);
    }
  }
  if (choices.decimalSeparator && choices.decimalSeparator === choices.groupingSeparator)
    problems.groupingSeparator = "This must be another sign than the one before the last two digits.";
  return problems;
}
