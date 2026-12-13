export const COMPANY_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Dubai",
  "Asia/Singapore",
  "Australia/Sydney",
] as const;

export function fiscalMonthLabel(month: number) {
  return new Intl.DateTimeFormat("en", {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2026, month - 1, 1)));
}

export function companyLogoPath(companyId: string, version?: string) {
  const base = `/companies/${encodeURIComponent(companyId)}/logo`;
  return version ? `${base}?v=${encodeURIComponent(version)}` : base;
}
