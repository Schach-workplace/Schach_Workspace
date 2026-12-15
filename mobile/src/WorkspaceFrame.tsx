import { useEffect, useState, type ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, type ImageURISource, type ImageSourcePropType } from "react-native";
import { Image, Pressable, Text, Box } from "./GluestackUI";
import { SafeAreaView } from "react-native-safe-area-context";
import { Action } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";
import { inboxIndicator } from "../../shared/workspaceNavigation";
import bellIcon from "../assets/tabs/bell.png";
import aiChatIcon from "../assets/tabs/sparkles.png";

export interface WorkspaceFrameProps {
  children: ReactNode;
  roleName?: string;
  companies: { id: string; name: string }[];
  company: string;
  companyLogo?: ImageURISource;
  scopeKey: string;
  foreground: boolean;
  preserveMounted?: boolean;
  scroll?: boolean;
  showsHorizontalScrollIndicator?: boolean;
  showsVerticalScrollIndicator?: boolean;
  safeBottom?: boolean;
  showCompanyHeader?: boolean;
  fill?: boolean;
  unreadNotifications?: number;
  onOpenAiChat?: () => void;
  onOpenInbox?: () => void;
  onOpenTaskSearch?: () => void;
  error?: string;
  onSwitchCompany: (id: string) => void;
  onDismissError: () => void;
}

export default function WorkspaceFrame({
  children,
  roleName,
  companies,
  company,
  companyLogo,
  scopeKey,
  foreground,
  preserveMounted = false,
  scroll = true,
  showsHorizontalScrollIndicator = false,
  showsVerticalScrollIndicator = false,
  safeBottom = false,
  showCompanyHeader = true,
  fill = false,
  unreadNotifications = 0,
  onOpenAiChat,
  onOpenInbox,
  onOpenTaskSearch,
  error,
  onSwitchCompany,
  onDismissError,
}: WorkspaceFrameProps) {
  const { width, fontScale } = useWindowDimensions();
  const showChatLabel = width >= (onOpenTaskSearch ? 460 : 390) && fontScale <= 1.25;
  const inbox = inboxIndicator(unreadNotifications);
  const [failedLogo, setFailedLogo] = useState("");
  const [browserLogo, setBrowserLogo] = useState<{
    source: string;
    objectUrl: string;
  } | null>(null);
  const logoUrl = companyLogo?.uri;
  const authorization = companyLogo?.headers?.Authorization;
  useEffect(() => {
    if (Platform.OS !== "web" || !logoUrl || !authorization) return;
    const request = new AbortController();
    let objectUrl = "";
    void fetch(logoUrl, {
      headers: { Authorization: authorization },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: request.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const blob = await response.blob();
        if (request.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setBrowserLogo({ source: logoUrl, objectUrl });
      })
      .catch(() => {});
    return () => {
      request.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [logoUrl, authorization]);
  const logo =
    Platform.OS !== "web"
      ? companyLogo
      : logoUrl && browserLogo?.source === logoUrl
        ? { uri: browserLogo.objectUrl }
        : undefined;
  const companyName =
    companies.find((entry) => entry.id === company)?.name ?? "Workspace";
  return (
    <SafeAreaView
      edges={
        safeBottom
          ? ["top", "left", "right", "bottom"]
          : ["top", "left", "right"]
      }
      style={s.root}
    >
      <Box style={showCompanyHeader ? s.header : s.hidden}>
        <Box style={s.identity}>
          <Box
            style={s.companyMark}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {logo?.uri && logo.uri !== failedLogo ? (
              <Image
                accessibilityIgnoresInvertColors
                source={logo}
                style={s.companyLogo}
                resizeMode="contain"
                onError={() => setFailedLogo(logo.uri!)}
              />
            ) : (
              <Text style={s.companyMarkText} maxFontSizeMultiplier={1.4}>
                {companyName.trim().slice(0, 1).toLocaleUpperCase() || "W"}
              </Text>
            )}
          </Box>
          <Box style={s.identityText}>
            <Text
              style={s.brand}
              accessibilityRole="header"
              accessibilityLabel={companyName}
              numberOfLines={1}
            >
              {companyName}
            </Text>
            {!!roleName && (
              <Text
                style={s.role}
                accessibilityLabel={roleName}
                numberOfLines={1}
              >
                {roleName}
              </Text>
            )}
          </Box>
          {foreground && (onOpenAiChat || onOpenInbox || onOpenTaskSearch) && (
            <Box style={s.headerActions}>
              {onOpenTaskSearch && (
                <HeaderButton label="Search tasks" testID="workspace-search"
                  onPress={onOpenTaskSearch} />
              )}
              {onOpenAiChat && (
                <HeaderButton
                  label="AI Chat"
                  accent
                  visibleLabel={showChatLabel}
                  icon={aiChatIcon}
                  testID="workspace-ai-chat"
                  onPress={onOpenAiChat}
                />
              )}
              {onOpenInbox && (
                <HeaderButton
                  label={inbox.label}
                  badge={inbox.badge}
                  icon={bellIcon}
                  testID="workspace-header-inbox"
                  onPress={onOpenInbox}
                />
              )}
            </Box>
          )}
        </Box>
        {companies.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.companies}
          >
            {companies.map((c) => (
              <Pressable
                key={c.id}
                accessibilityRole="button"
                accessibilityLabel={c.name}
                accessibilityHint="Switch company workspace"
                accessibilityState={{ selected: company === c.id }}
                onPress={() => onSwitchCompany(c.id)}
                style={({ pressed }) => [
                  s.company,
                  company === c.id && s.activeCompany,
                  pressed && s.pressed,
                ]}
              >
                <Text
                  style={[s.companyText, company === c.id && s.activeText]}
                  numberOfLines={2}
                >
                  {company === c.id ? "✓ " : ""}
                  {c.name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </Box>
      {!!error && (
        <Box style={s.error}>
          <StatusNotice
            tone="error"
            action={<Action title="Dismiss error" onPress={onDismissError} />}
          >
            {error}
          </StatusNotice>
        </Box>
      )}
      {foreground || preserveMounted ? (
        <Box
          key={scopeKey}
          style={[s.content, { opacity: foreground ? 1 : 0 }]}
          pointerEvents={foreground ? "auto" : "none"}
          accessibilityElementsHidden={!foreground}
          importantForAccessibility={
            foreground ? "auto" : "no-hide-descendants"
          }
        >
          {scroll ? (
            <ScrollView
              automaticallyAdjustKeyboardInsets
              showsHorizontalScrollIndicator={showsHorizontalScrollIndicator}
              showsVerticalScrollIndicator={showsVerticalScrollIndicator}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={s.body}
            >
              {children}
            </ScrollView>
          ) : (
            <Box style={fill ? s.fillBody : s.flexBody}>{children}</Box>
          )}
        </Box>
      ) : (
        <Box style={s.notice}>
          <StatusNotice>
            Return to the app to check current company access.
          </StatusNotice>
        </Box>
      )}
    </SafeAreaView>
  );
}

function HeaderButton({
  label,
  visibleLabel,
  badge,
  icon,
  onPress,
  testID,
  accent,
}: {
  label: string;
  visibleLabel?: boolean;
  badge?: string | number;
  icon?: ImageSourcePropType;
  onPress: () => void;
  testID: string;
  accent?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        s.headerButton,
        accent && s.aiButton,
        pressed && s.pressed,
        focused && s.headerButtonFocused,
      ]}
    >
      <Box
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={s.headerButtonContent}
      >
        {icon ? (
          <Image source={icon} style={s.headerIcon} accessible={false} />
        ) : (
          <Box style={s.searchIcon}>
            <Box style={s.searchLens} />
            <Box style={s.searchHandle} />
          </Box>
        )}
        {visibleLabel && <Text style={s.headerLabel}>{label}</Text>}
        {badge !== undefined && (
          <Box style={s.inboxBadge} pointerEvents="none">
            <Text maxFontSizeMultiplier={1.2} style={s.inboxBadgeText}>{badge}</Text>
          </Box>
        )}
      </Box>
    </Pressable>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  hidden: { display: "none" },
  header: {
    alignSelf: "center",
    width: "100%",
    maxWidth: metrics.maxContent,
    paddingHorizontal: space.lg,
    paddingVertical: 6,
    gap: space.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  identity: { flexDirection: "row", alignItems: "center", gap: space.sm },
  identityText: { flex: 1, minWidth: 0 },
  companyMark: {
    height: 38,
    width: 38,
    borderRadius: metrics.radius,
    backgroundColor: colors.accentSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  companyLogo: { width: 30, height: 30 },
  companyMarkText: {
    color: colors.accent,
    fontSize: typeScale.title,
    fontWeight: "700",
  },
  brand: {
    fontSize: typeScale.body,
    lineHeight: leading.meta,
    fontWeight: "700",
    color: colors.text,
  },
  role: {
    fontSize: typeScale.meta,
    lineHeight: leading.meta,
    color: colors.secondary,
  },
  headerActions: { flexDirection: "row", gap: space.xs },
  headerButton: {
    minWidth: metrics.touch,
    minHeight: metrics.touch,
    borderRadius: metrics.radius,
    borderWidth: 1,
    borderColor: "transparent",
    backgroundColor: colors.canvas,
    justifyContent: "center",
  },
  aiButton: { backgroundColor: colors.accentSoft },
  headerButtonFocused: { borderColor: colors.focus },
  headerButtonContent: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    minHeight: metrics.touch - 2,
    paddingHorizontal: 10,
    gap: space.xs,
  },
  headerIcon: { width: 22, height: 22, tintColor: colors.accent },
  searchIcon: { width: 22, height: 22 },
  searchLens: { width: 15, height: 15, borderRadius: 8, borderWidth: 2, borderColor: colors.accent },
  searchHandle: {
    position: "absolute", width: 9, height: 2, left: 12, top: 15,
    borderRadius: 1, backgroundColor: colors.accent, transform: [{ rotate: "45deg" }],
  },
  headerLabel: { color: colors.accent, fontSize: typeScale.meta, fontWeight: "700" },
  inboxBadge: {
    position: "absolute",
    top: 1,
    right: 1,
    minWidth: 18,
    minHeight: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.surface,
    backgroundColor: colors.attention,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  inboxBadgeText: { color: colors.onAccent, fontSize: 10, lineHeight: 13, fontWeight: "700" },
  companies: { gap: space.sm, paddingTop: space.xs, alignItems: "center" },
  company: {
    minHeight: metrics.touch,
    minWidth: metrics.touch,
    maxWidth: 240,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: metrics.radius,
    backgroundColor: colors.canvas,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.controlBorder,
  },
  activeCompany: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  companyText: {
    fontSize: typeScale.support,
    color: colors.secondary,
    fontWeight: "600",
    flexShrink: 1,
  },
  activeText: { color: colors.accent },
  pressed: { backgroundColor: colors.accentSoft },
  content: { flex: 1, backgroundColor: colors.canvas },
  body: {
    alignSelf: "center",
    width: "100%",
    maxWidth: metrics.maxContent,
    padding: metrics.gutter,
    paddingBottom: space.xxl,
    gap: space.sm,
  },
  flexBody: {
    flex: 1,
    alignSelf: "center",
    width: "100%",
    maxWidth: metrics.maxContent,
    paddingHorizontal: metrics.gutter,
    paddingBottom: space.sm,
  },
  fillBody: { flex: 1 },
  error: {
    alignSelf: "center",
    width: "100%",
    maxWidth: metrics.maxContent,
    paddingHorizontal: metrics.gutter,
    paddingVertical: space.sm,
  },
  notice: {
    padding: metrics.gutter,
  },
});
