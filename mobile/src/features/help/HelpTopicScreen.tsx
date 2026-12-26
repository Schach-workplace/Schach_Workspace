import { StyleSheet, View } from "react-native";
import { HELP_TOPICS, helpInTopic } from "../../../../shared/help";
import { space } from "../../ui/theme";
import { PageFrame } from "../shell/PageFrame";
import { HelpRow } from "./HelpRow";

export type HelpTopicScreenProps = { topic: (typeof HELP_TOPICS)[number] };

/** The articles of one topic of the help center. */
export function HelpTopicScreen({ topic }: HelpTopicScreenProps) {
  return (
    <PageFrame page="/help/topic" title={topic.title} subtitle="Help" always>
      {helpInTopic(topic.id, "app").map((article) => (
        <HelpRow key={article.id} article={article} />
      ))}
      <View style={styles.end} />
    </PageFrame>
  );
}

const styles = StyleSheet.create({ end: { height: space.fields } });
