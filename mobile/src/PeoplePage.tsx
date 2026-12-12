import type { ReactNode } from "react";
import { ScrollView } from "react-native";
import { Page } from "./Workspace";
import KeyboardFrame from "./KeyboardFrame";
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
            contentContainerStyle={{ gap: 12, paddingBottom: 32 }}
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
