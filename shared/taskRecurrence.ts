// Keep date-only deadlines in UTC. Each new occurrence starts from the
// previous deadline, including the shorter month adjustment in advanceDate.
export function nextRepeatDate(date: string, recurrence: string): string {
  const next = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(next.getTime())) return '';
  if (recurrence === 'daily' || recurrence === 'weekly') {
    next.setUTCDate(next.getUTCDate() + (recurrence === 'daily' ? 1 : 7));
  } else if (recurrence === 'monthly') {
    const day = next.getUTCDate();
    next.setUTCMonth(next.getUTCMonth() + 1, 1);
    const last = new Date(next);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    next.setUTCDate(Math.min(day, last.getUTCDate()));
  } else return '';
  return next.toISOString().slice(0, 10);
}

export function repeatDates(date: string, recurrence: string): string[] {
  const dates: string[] = [];
  for (let i = 0; i < 3; i++) {
    date = nextRepeatDate(date, recurrence);
    if (!date) break;
    dates.push(date);
  }
  return dates;
}
