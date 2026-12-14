import type { ReactNode } from "react";
import { ScrollView } from "react-native";
import { Page } from "./Workspace";
import KeyboardFrame from "./KeyboardFrame";
import { space } from "./mobileTheme";
export default function PeoplePage({
  children,
  scroll = true,
}: {
  children: ReactNode;
  scroll?: boolean;
}) {
  return (
    <Page scroll={false} safeBottom preserveMounted>
      <KeyboardFrame>
        {scroll ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ gap: space.md, paddingBottom: space.xxl }}
          >
            {children}
          </ScrollView>
        ) : (
          children
        )}
      </KeyboardFrame>
    </Page>
  );
}
