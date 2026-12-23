// M4-T01.3: the time zones of a specific time. The zone of the company comes first, then the ones that are used
// most, then all others that the phone knows.

const COMMON = [
  "UTC",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "Australia/Sydney",
];

/** "India, IST", "Dubai", "New York". */
export function zoneName(id: string): string {
  if (id === "Asia/Kolkata" || id === "Asia/Calcutta") return "India, IST";
  return (id.split("/").at(-1) ?? id).replaceAll("_", " ");
}

export type ZoneChoice = { id: string; label: string; detail?: string; words: string };

/** @param company the zone of the company @param chosen stays in the list, also when the phone does not know it */
export function zoneChoices(company: string, chosen: string): ZoneChoice[] {
  const ids = [
    ...new Set([company, chosen, ...COMMON, ...(Intl.supportedValuesOf?.("timeZone") ?? [])]),
  ].filter((id) => id && (id !== "Asia/Calcutta" || id === company));
  return ids.map((id) => {
    const area = id.split("/").slice(0, -1).join(", ").replaceAll("_", " ");
    return {
      id,
      label: zoneName(id),
      detail: id === company ? "Time zone of your company" : area || undefined,
      words: `${id} ${id.replaceAll("_", " ")}`,
    };
  });
}

/** "1:30 am, GMT-4": tells the two equal times of a clock change apart. */
export function twiceLabel(instant: string, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "shortOffset",
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((one) => one.type === type)?.value ?? "";
  return `${part("hour")}:${part("minute")} ${part("dayPeriod").toLowerCase()}, ${part("timeZoneName")}`;
}
