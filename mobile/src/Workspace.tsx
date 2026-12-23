// The page frame of the old screens. The app data lives in features/shell and is
// only passed on here for them; new screens import it from there, never from here.
import { colors, metrics, typeScale } from "./mobileTheme";
import { router } from "expo-router";
import WorkspaceFrame from "./WorkspaceFrame";
import WorkspaceTaskSearch from "./WorkspaceTaskSearch";
import { companyLogoPath } from "../../shared/companySettings";
import { workspaceRoleLabels } from "../../shared/workspaceNavigation";
import { unreadNotificationCount } from "./tabBadges";
import { useState, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import { client } from "./client";
import { useWorkspace } from "./features/shell/WorkspaceProvider";
export type {
  CallConnection,
  Conversation,
  Message,
  NativeBudget,
  NativeExpense,
  NativeExpenseCategory,
  Person,
  TaskActivity,
  WorkCompany,
  WorkData,
  WorkDepartment,
  WorkTask,
} from "./features/shell/workspaceTypes";
export { WorkspaceProvider, useWorkspace } from "./features/shell/WorkspaceProvider";
export function Page({
  children,
  scroll = true,
  showsHorizontalScrollIndicator,
  showsVerticalScrollIndicator,
  safeBottom = false,
  preserveMounted = false,
  showCompanyHeader = true,
  fill = false,
  aiChatProjectId,
}: {
  children: ReactNode;
  scroll?: boolean;
  showsHorizontalScrollIndicator?: boolean;
  showsVerticalScrollIndicator?: boolean;
  safeBottom?: boolean;
  preserveMounted?: boolean;
  showCompanyHeader?: boolean;
  fill?: boolean;
  aiChatProjectId?: string;
}) {
  const w = useWorkspace();
  const logoId = w.work?.company.id === w.company ? w.work.company.logoId : undefined;
  const headerWork =
    showCompanyHeader && w.foreground && w.session && w.company &&
    w.work?.company.id === w.company
      ? w.work
      : null;
  const scope = JSON.stringify([client.endpoint, w.company, w.session?.user.id, w.policyEpoch]);
  const [taskSearchScope, setTaskSearchScope] = useState("");
  if (taskSearchScope && (!headerWork || taskSearchScope !== scope)) setTaskSearchScope("");
  return (
    <>
    <WorkspaceFrame
      roleName={headerWork ? workspaceRoleLabels[headerWork.me.role] : undefined}
      appActive={w.appActive}
      onRetry={() => w.retryCompanyAccess().catch(e => w.setError(e.message))}
      activeCall={!!w.call}
      companies={w.session?.companies ?? []}
      company={w.company}
      companyLogo={showCompanyHeader && w.foreground && logoId && client.token ? {
        uri: client.endpoint + "/api" + companyLogoPath(w.company, logoId),
        headers: { Authorization: "Bearer " + client.token },
        cache: "reload",
      } : undefined}
      scopeKey={w.company + ":" + w.session?.user.id}
      foreground={w.foreground}
      scroll={scroll}
      showsHorizontalScrollIndicator={showsHorizontalScrollIndicator}
      showsVerticalScrollIndicator={showsVerticalScrollIndicator}
      safeBottom={safeBottom}
      preserveMounted={preserveMounted}
      showCompanyHeader={showCompanyHeader}
      fill={fill}
      unreadNotifications={unreadNotificationCount(headerWork)}
      onOpenAiChat={
        headerWork
          ? () => router.push({
              pathname: "/ai-chat",
              params: { company: w.company, project: aiChatProjectId },
            })
          : undefined
      }
      onOpenInbox={safeBottom && headerWork ? () => router.push({ pathname: "/(tabs)/inbox", params: { view: "notifications" } }) : undefined}
      onOpenTaskSearch={headerWork ? () => setTaskSearchScope(scope) : undefined}
      error={w.error}
      onSwitchCompany={w.switchCompany}
      onDismissError={() => w.setError("")}
    >
      {children}
    </WorkspaceFrame>
    {headerWork && taskSearchScope === scope && (
      <WorkspaceTaskSearch tasks={headerWork.tasks}
        onClose={() => setTaskSearchScope("")}
        onOpen={(id) => {
          setTaskSearchScope("");
          router.push({ pathname: "/task/[id]", params: { id, company: w.company } });
        }} />
    )}
    </>
  );
}

export const styles = StyleSheet.create({
  root: { flex: 1, padding: metrics.gutter, backgroundColor: colors.canvas },
  heading: {
    fontSize: typeScale.heading,
    fontWeight: "700",
    color: colors.text,
    marginVertical: 16,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: metrics.radius,
    minHeight: metrics.input,
    fontSize: typeScale.body,
    color: colors.text,
    backgroundColor: colors.surface,
    padding: 12,
    marginVertical: 8,
  },
  error: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#fdecea",
    borderRadius: 8,
    padding: 8,
    marginBottom: 8,
  },
  message: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    borderRadius: 16,
    marginVertical: 5,
  },
});
