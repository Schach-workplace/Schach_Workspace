import { router } from "expo-router";
import type { HelpArticle } from "../../../../shared/help";
import { ListRow } from "../../ui/ListRow";

export type HelpRowProps = { article: HelpArticle; first?: boolean };

/** One article in a list. */
export function HelpRow({ article, first }: HelpRowProps) {
  const only = article.app ? "" : "On the website";
  return (
    <ListRow
      title={article.title}
      second={only || undefined}
      first={first}
      testID={`help-${article.id}`}
      onPress={() => router.push({ pathname: "/help/[id]", params: { id: article.id } })}
    />
  );
}
