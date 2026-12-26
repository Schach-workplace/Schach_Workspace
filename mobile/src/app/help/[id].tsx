// One article of the help center (features/help/HelpArticleScreen.tsx).
import { Redirect, useLocalSearchParams } from "expo-router";
import { helpArticle } from "../../../../shared/help";
import { HelpArticleScreen } from "../../features/help/HelpArticleScreen";
import { useWorkspace } from "../../features/shell/WorkspaceProvider";

export default function Route() {
  const w = useWorkspace();
  const { id = "" } = useLocalSearchParams<{ id?: string }>();
  if (!w.session && !w.restoring) return <Redirect href="/login" />;
  const article = helpArticle(id);
  // A link to an article that does not exist any more
  return article ? <HelpArticleScreen key={article.id} article={article} /> : <Redirect href="/help" />;
}
