import { useEffect, useState, type ReactNode } from "react";
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ImageURISource,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Action } from "./ConnectUI";
import { StatusNotice } from "./MobileUI";
import { colors, leading, metrics, space, typeScale } from "./mobileTheme";

export interface WorkspaceFrameProps {
  children: ReactNode;
  userName?: string;
  companies: { id: string; name: string }[];
  company: string;
  companyLogo?: ImageURISource;
  scopeKey: string;
  foreground: boolean;
  preserveMounted?: boolean;
  scroll?: boolean;
  showsVerticalScrollIndicator?: boolean;
  safeBottom?: boolean;
  showCompanyHeader?: boolean;
  headerAction?: ReactNode;
  error?: string;
  onSwitchCompany: (id: string) => void;
  onDismissError: () => void;
}

export default function WorkspaceFrame({
  children,
  userName,
  companies,
  company,
  companyLogo,
  scopeKey,
  foreground,
  preserveMounted = false,
  scroll = true,
  showsVerticalScrollIndicator,
  safeBottom = false,
  showCompanyHeader = true,
  headerAction,
  error,
  onSwitchCompany,
  onDismissError,
}: WorkspaceFrameProps) {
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
      <View style={showCompanyHeader ? s.header : s.hidden}>
        <View style={s.identity}>
          <View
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
          </View>
          <View style={s.identityText}>
            <Text
              style={s.brand}
              accessibilityRole="header"
              accessibilityLabel={companyName}
              numberOfLines={2}
            >
              {companyName}
            </Text>
            {!!userName && (
              <Text
                style={s.user}
                accessibilityLabel={userName}
                numberOfLines={2}
              >
                {userName}
              </Text>
            )}
          </View>
          {headerAction}
        </View>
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
      </View>
      {!!error && (
        <View style={s.error}>
          <StatusNotice
            tone="error"
            action={<Action title="Dismiss error" onPress={onDismissError} />}
          >
            {error}
          </StatusNotice>
        </View>
      )}
      {foreground || preserveMounted ? (
        <View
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
              showsVerticalScrollIndicator={showsVerticalScrollIndicator}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={s.body}
            >
              {children}
            </ScrollView>
          ) : (
            <View style={s.flexBody}>{children}</View>
          )}
        </View>
      ) : (
        <View style={s.notice}>
          <StatusNotice>
            Return to the app to check current company access.
          </StatusNotice>
        </View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  hidden: { display: "none" },
  header: {
    alignSelf: "center",
    width: "100%",
    maxWidth: metrics.maxContent,
    paddingHorizontal: metrics.gutter,
    paddingVertical: space.xs,
    gap: space.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  identity: { flexDirection: "row", alignItems: "center", gap: space.md },
  identityText: { flex: 1, minWidth: 0 },
  companyMark: {
    minHeight: 40,
    minWidth: 40,
    padding: space.xs,
    borderRadius: metrics.radius,
    backgroundColor: colors.accentSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  companyLogo: { width: 32, height: 32 },
  companyMarkText: {
    color: colors.accent,
    fontSize: typeScale.title,
    fontWeight: "700",
  },
  brand: {
    fontSize: typeScale.title,
    lineHeight: leading.title,
    fontWeight: "700",
    color: colors.text,
  },
  user: {
    fontSize: typeScale.support,
    lineHeight: leading.support,
    color: colors.secondary,
  },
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
