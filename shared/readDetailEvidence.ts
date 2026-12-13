type Cursor = { hasMore: boolean; cursor: string };

export async function readDetailEvidence<T>(
  read: (path: string) => Promise<unknown>,
  path: string,
  key: "task" | "expense",
): Promise<T> {
  const result = (await read(path)) as Record<string, unknown>;
  const record = result[key] as Record<string, unknown>;
  const evidence = result.evidence as Record<string, Cursor> | undefined;
  const people = [...((result.people ?? []) as { id: string }[])];

  for (const field of key === "task"
    ? ["comments", "timeEntries", "attachments"]
    : ["receipts"]) {
    let meta = evidence?.[field];
    const seen = new Set<string>();
    while (meta?.hasMore) {
      if (!meta.cursor || seen.has(meta.cursor))
        throw Error("Invalid evidence cursor.");
      seen.add(meta.cursor);
      const params = new URLSearchParams({ limit: "100", cursor: meta.cursor });
      const endpoint = field === "timeEntries" ? "time" : field;
      const page = (await read(`${path}/${endpoint}?${params}`)) as Record<
        string,
        unknown
      >;
      record[field] = [
        ...(record[field] as unknown[]),
        ...(page[field] as unknown[]),
      ];
      people.push(...((page.people ?? []) as { id: string }[]));
      meta = { hasMore: !!page.hasMore, cursor: String(page.cursor ?? "") };
    }
  }

  result.people = [
    ...new Map(people.map((person) => [person.id, person])).values(),
  ];
  return result as T;
}
