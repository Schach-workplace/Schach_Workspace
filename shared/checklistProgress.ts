export function checklistProgress(items: readonly { done: boolean }[]) {
  if (!items.length) return undefined;
  const completed = items.filter((item) => item.done).length;
  return { completed, percent: Math.round((100 * completed) / items.length) };
}
