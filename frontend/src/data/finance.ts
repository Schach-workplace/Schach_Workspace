import { FINANCE_CURRENCIES } from '../../../shared/finance/money';

export const MAX_MONEY_MINOR = 1_000_000_000_000;
export const SUPPORTED_CURRENCIES = FINANCE_CURRENCIES;

export function parseMoney(input: string): number {
  const value = input.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(value))
    throw new Error('Enter a nonnegative amount with up to two decimal places, without commas.');
  const [major, fraction = ''] = value.split('.');
  const minor = BigInt(major) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (minor > BigInt(MAX_MONEY_MINOR)) throw new Error('Amount exceeds the supported limit.');
  return Number(minor);
}

export { formatExactMoney as formatMoney } from '../../../shared/finance/money';

export { budgetUsage, financeSummary, fiscalYearRange, fiscalYearStart, type ExpenseTotals } from '../../../shared/finance/summary';
