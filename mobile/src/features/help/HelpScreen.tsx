// The help center: search, or choose a topic. The articles are in shared/help, the same as on the website.
import { router } from "expo-router";
import { useDeferredValue, useState } from "react";
import { StyleSheet, View } from "react-native";
import { HELP_TOPICS, searchHelp, type HelpTopicId } from "../../../../shared/help";
import { IconBox } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { ScreenState } from "../../ui/ScreenState";
import { SearchField } from "../../ui/SearchField";
import { SectionTitle } from "../../ui/SectionTitle";
import { space } from "../../ui/theme";
import { PageFrame } from "../shell/PageFrame";
import { HelpRow } from "./HelpRow";

const ICON: Record<HelpTopicId, AppIcon> = {
  start: icons.home,
  tasks: icons.tasks,
  projects: icons.projects,
  chat: icons.chat,
  calls: icons.call,
  meetings: icons.meetings,
  requests: icons.requests,
  finance: icons.finance,
  goals: icons.goals,
  people: icons.people,
  knowledge: icons.knowledge,
  settings: icons.settings,
  problems: icons.missing,
};

export function HelpScreen() {
  const [query, setQuery] = useState("");
  const asked = useDeferredValue(query.trim());
  const found = asked ? searchHelp(asked, "app") : [];
  return (
    <PageFrame page="/help" title="Help" always>
      <View style={styles.search}>
        <SearchField label="What do you want to do?" value={query} onChange={setQuery} />
      </View>
      {!asked ? (
        <>
          <SectionTitle title="Topics" />
          {HELP_TOPICS.map(({ id, title, detail }, at) => (
            <ListRow
              key={id}
              title={title}
              second={detail}
              lead={<IconBox icon={ICON[id]} />}
              first={!at}
              testID={`help-topic-${id}`}
              onPress={() => router.push({ pathname: "/help/topic", params: { topic: id } })}
            />
          ))}
        </>
      ) : found.length ? (
        <>
          <SectionTitle title={found.length === 1 ? "1 answer" : `${found.length} answers`} />
          {found.map((article, at) => (
            <HelpRow key={article.id} article={article} first={!at} />
          ))}
        </>
      ) : (
        <ScreenState icon={icons.search} title="No answer found" detail="Try another word, or clear the search and choose a topic." />
      )}
      <View style={styles.end} />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  search: { paddingTop: space.wide, paddingHorizontal: space.lg },
  end: { height: space.fields },
});
