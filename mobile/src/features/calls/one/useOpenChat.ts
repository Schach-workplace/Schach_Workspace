// M8-T04: from the call to its chat, without opening the same chat twice.
import { router, usePathname } from "expo-router";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export function useOpenChat() {
  const w = useWorkspace();
  const path = usePathname();
  return (id: string) => {
    if (!id || path === `/chat/${id}` || path === `/chat/${encodeURIComponent(id)}`) return;
    router.push({ pathname: "/chat/[id]", params: { id, company: w.company } });
  };
}
