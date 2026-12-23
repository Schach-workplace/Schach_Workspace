import { createContext, useContext, type ReactNode } from "react";
import { useWorkspaceController } from "./useWorkspaceController";

// The only context of the app data. Old pages reach it through Workspace.tsx,
// new pages import it from here.
const Context = createContext<ReturnType<typeof useWorkspaceController> | null>(null);
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const value = useWorkspaceController();
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useWorkspace() {
  const value = useContext(Context);
  if (!value) throw new Error("Workspace provider is missing");
  return value;
}
