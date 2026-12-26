// M11-T01.2: the tab More. Every page of the app as a tile in three sections, and a field that finds them.
import { router, useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState, type ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Field } from "../../ui/Field";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { border, size, space } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { PageFrame } from "../shell/PageFrame";
import { SwitchCompanySheet } from "../shell/SwitchCompanySheet";
import { tabHref } from "../shell/tabs";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { moreEntries, moreSections, type MoreEntry } from "./moreEntries";
import { SignOutSheet } from "./SignOutSheet";

// Another company, person or right: the search text goes away, and the sheets close
export function MoreScreen() {
  const w = useWorkspace();
  return <MorePage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} />;
}

function MorePage() {
  const w = useWorkspace();
  const [query, setQuery] = useState("");
  const [sheet, setSheet] = useState<"switch-company" | "sign-out" | null>(null);
  const columns = useColumns();

  const ready = w.foreground && !!w.work;
  const entries = moreEntries({
    ready,
    role: w.work?.me.role,
    companies: w.session?.companies?.length ?? 0,
  });
  const sections = moreSections(entries, query);

  const open = ({ opens }: MoreEntry) => {
    if (opens === "switch-company" || opens === "sign-out") setSheet(opens);
    else if (opens === "/account" || opens === "/help") router.push(opens);
    else
      router.push({
        pathname: opens,
        params: opens === "/intelligence/[id]" ? { company: w.company, id: "history" } : { company: w.company },
      });
  };

  const content = (
    <>
      <View style={styles.search}>
        <Field
          label="Find a page"
          icon={icons.search}
          tight
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
          inputMode="search"
          returnKeyType="search"
          testID="more-module-search"
        />
        {query ? (
          <TextButton
            label="Clear search"
            icon={icons.close}
            onPress={() => setQuery("")}
            style={styles.clear}
            testID="more-clear-search"
          />
        ) : null}
      </View>
      {sections.map(({ title, entries: tiles }) => (
        <View key={title}>
          <SectionTitle title={title} />
          <View style={styles.grid}>
            {linesOf(tiles, columns).map((line) => (
              <View key={line[0].id} style={styles.line}>
                {line.map((entry) => (
                  <Tile
                    key={entry.id}
                    label={entry.title}
                    icon={icons[entry.icon]}
                    onPress={() => open(entry)}
                    style={styles.tile}
                    testID={`module-${entry.id}`}
                  />
                ))}
                {/* The last tile alone stays as wide as the others */}
                {line.length < columns ? <View style={styles.rest} /> : null}
              </View>
            ))}
          </View>
        </View>
      ))}
      {sections.length ? null : (
        <ScreenState icon={icons.search} title="No page found" detail="Check the spelling, or try another word." />
      )}
      <View style={styles.end} />
    </>
  );

  return (
    <>
      {ready ? (
        <PageFrame page="/more" title="More">
          {content}
        </PageFrame>
      ) : (
        <WithoutCompany>{content}</WithoutCompany>
      )}
      <SwitchCompanySheet open={sheet === "switch-company"} onClose={() => setSheet(null)} />
      <SignOutSheet open={sheet === "sign-out"} onClose={() => setSheet(null)} />
    </>
  );
}

/**
 * The page while the company is loading, without internet or after the access was lost. PageFrame hides its content
 * then, but the settings of the person and Sign out must stay in reach.
 */
function WithoutCompany({ children }: { children: ReactNode }) {
  const w = useWorkspace();
  const connection = useConnection();
  const focused = useIsFocused();
  const name = w.session?.companies?.find(({ id }) => id === w.company)?.name;
  return (
    <>
      {focused ? <StatusBar style="light" /> : null}
      <Screen
        title="More"
        topBar={{
          large: true,
          company: name ? { name } : undefined,
          onBack: () => router.dismissTo(tabHref("home")),
          backLabel: "Back to Home",
        }}
        offlineAware={connection.strip ?? false}
        aboveTabs
      >
        <View style={styles.notice}>
          <Notice
            text="The pages of your company show here after your access is checked."
            action={{
              label: "Try again",
              spokenLabel: "Try again. Check your access",
              onPress: () => void connection.retry(),
            }}
          />
        </View>
        {children}
      </Screen>
    </>
  );
}

const WORD = 100; // "Development", the longest single word of a tile, at normal text size

/** Two tiles side by side while the longest word fits, else one under the other. */
function useColumns(): 1 | 2 {
  const { width, fontScale } = useWindowDimensions();
  const tile = (width - 2 * space.lg - space.near) / 2;
  const besideWord = 2 * border.control + space.md + space.sm + size.topBarIcon + space.near;
  return tile - besideWord >= WORD * fontScale ? 2 : 1;
}

function linesOf(entries: readonly MoreEntry[], columns: number): MoreEntry[][] {
  const lines: MoreEntry[][] = [];
  for (let i = 0; i < entries.length; i += columns) lines.push(entries.slice(i, i + columns));
  return lines;
}

const styles = StyleSheet.create({
  notice: { paddingTop: space.wide, paddingHorizontal: space.lg },
  search: { paddingTop: space.wide, paddingHorizontal: space.lg },
  clear: { alignSelf: "flex-start" },
  grid: { paddingHorizontal: space.lg, gap: space.near },
  line: { flexDirection: "row", gap: space.near },
  tile: { flex: 1 },
  // As wide as a tile: a tile shares only the room beside its own edge and padding (24 together)
  rest: { flex: 1, paddingHorizontal: space.near + border.control },
  end: { height: space.fields },
});
