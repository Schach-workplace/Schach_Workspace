/** Resolve only recognized sources and parameters from an authorized attention item. */
export function attentionRoute(company: string, kind: string, id: string, link = "") {
  if (!id || id.length > 100) return;
  const params = { company, id };
  if (kind === "task") return { pathname: "/task/[id]", params } as const;
  if (kind === "goal") return { pathname: "/goals/[id]", params } as const;
  if (kind === "expense") return { pathname: "/expense/[id]", params } as const;
  if (kind === "intake") return { pathname: "/intake/[id]", params } as const;
  if (kind === "report_export") {
    return { pathname: "/report/[id]", params: { ...params, kind: "job" } } as const;
  }
  if (kind === "finance_extraction") {
    return { pathname: "/finance/assistance", params: { company, extraction: id } } as const;
  }
  if (kind === "finance_duplicate") {
    return { pathname: "/finance/assistance", params: { company, tool: "duplicates", candidate: id } } as const;
  }
  const [base, raw] = link.split("?", 2);
  const query = new URLSearchParams(raw);
  const value = (key: string) => {
    const input = query.get(key) ?? "";
    return input.length > 100 ? "" : input;
  };
  if (kind === "finance_reconciliation" && base === "#finance" && value("company") === company) {
    return {
      pathname: "/finance/assistance",
      params: { company, tool: "reconciliation", row: id, import: value("import") },
    } as const;
  }
  if ((kind === "record" || kind === "bookmark") && base === "#connect") {
    const conversation = value("conversation");
    if (conversation) {
      return {
        pathname: "/chat/[id]",
        params: { company, id: conversation, messageId: value("message"), recordId: kind === "record" ? id : "" },
      } as const;
    }
  }
}

export type AttentionRoute = NonNullable<ReturnType<typeof attentionRoute>>;
