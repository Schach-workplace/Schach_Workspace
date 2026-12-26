// One article of the help center: where it is, the steps, and what is good to know.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { helpTopic, relatedHelp, stepParts, stepWords, type HelpArticle, type HelpWay } from "../../../../shared/help";
import { Button } from "../../ui/Button";
import { FoldCard } from "../../ui/FoldCard";
import { icons } from "../../ui/icons";
import { Notice } from "../../ui/Notice";
import { SectionTitle } from "../../ui/SectionTitle";
import { border, color, font, space, text } from "../../ui/theme";
import { StepRow } from "../knowledge/GuideText";
import { moreEntries } from "../more/moreEntries";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { HelpRow } from "./HelpRow";

export type HelpArticleScreenProps = { article: HelpArticle };

export function HelpArticleScreen({ article }: HelpArticleScreenProps) {
  const w = useWorkspace();
  const [website, setWebsite] = useState(false);
  const { app, web, who, tips = [], problems = [] } = article;
  const related = relatedHelp(article);
  const open = app?.open;
  const ready = w.foreground && !!w.work;
  // A page of More that this person does not have gets no button. The other pages check the rights themselves
  const rights = { role: w.work?.me.role, companies: w.session?.companies?.length ?? 0 };
  const inMore = (page: string, mine: boolean) =>
    moreEntries({ ...rights, ready, ...(mine ? {} : { role: "founder" }) }).some(({ opens }) => opens === page);
  const canOpen = !!open && ready && (inMore(open, true) || !inMore(open, false));

  return (
    <PageFrame page="/help/[id]" id={article.id} title={article.title} subtitle={helpTopic(article.topic)?.title} always>
      <View style={styles.block}>
        <Text style={styles.summary}>{article.summary}</Text>
        {who ? <Notice icon={icons.people} text={`Who can do this: ${who}`} /> : null}
        {app ? null : <Notice text="You do this on the website, not in the app." />}
      </View>
      {app ? (
        <>
          <Way way={app} />
          {canOpen ? (
            <View style={styles.open}>
              <Button
                kind="line"
                label="Open this page"
                icon={icons.next}
                testID="help-open"
                // The check of the articles makes sure that the page exists
                onPress={() => router.push({ pathname: open, params: { company: w.company } } as never)}
              />
            </View>
          ) : null}
        </>
      ) : web ? (
        <Way way={web} />
      ) : null}
      {tips.length ? (
        <>
          <SectionTitle title="Good to know" />
          <View style={styles.block}>
            {tips.map((tip) => (
              <Notice key={tip} text={stepWords(tip)} />
            ))}
          </View>
        </>
      ) : null}
      {problems.length ? (
        <>
          <SectionTitle title="If it does not work" />
          <View style={styles.list}>
            {problems.map(({ problem, answer }) => (
              <View key={problem} accessible style={styles.problem}>
                <Text style={styles.question}>{stepWords(problem)}</Text>
                <Text style={styles.answer}>
                  <Words of={answer} />
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
      {app && web ? (
        <View style={styles.block}>
          <FoldCard title="On the website" summary={web.where.join(", ")} open={website} onToggle={() => setWebsite(!website)}>
            {web.steps.map((step, at) => (
              <Text key={step} style={styles.answer}>
                {at + 1}. <Words of={step} />
              </Text>
            ))}
          </FoldCard>
        </View>
      ) : null}
      {related.length ? (
        <>
          <SectionTitle title="See also" />
          {related.map((one, at) => (
            <HelpRow key={one.id} article={one} first={!at} />
          ))}
        </>
      ) : null}
      <View style={styles.end} />
    </PageFrame>
  );
}

/** The way to the page, then the steps. */
function Way({ way }: { way: HelpWay }) {
  return (
    <>
      <SectionTitle title="Where it is" />
      <Text accessibilityLabel={way.where.join(", then ")} style={styles.where}>
        {way.where.join("  ›  ")}
      </Text>
      <SectionTitle title="How to do it" />
      {way.steps.map((step, at) => (
        <StepRow key={step} number={at + 1} spoken={stepWords(step)} first={!at}>
          <Words of={step} />
        </StepRow>
      ))}
    </>
  );
}

/** The names of controls are bold, so that the eye finds them. */
function Words({ of }: { of: string }) {
  return stepParts(of).map(({ text: words, control }, at) =>
    control ? (
      <Text key={at} style={styles.control}>
        {words}
      </Text>
    ) : (
      words
    ),
  );
}

const styles = StyleSheet.create({
  block: { paddingTop: space.wide, paddingHorizontal: space.lg, gap: space.md },
  summary: { ...text.longText, color: color.ink },
  where: { ...text.rowTitle, color: color.ink, paddingHorizontal: space.lg, paddingBottom: space.xs },
  open: { paddingTop: space.wide, paddingHorizontal: space.lg, alignItems: "flex-start" },
  list: { borderTopWidth: border.line, borderTopColor: color.line },
  problem: {
    paddingVertical: space.wide,
    paddingHorizontal: space.lg,
    gap: space.xs,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  question: { ...text.rowTitle, color: color.ink },
  answer: { ...text.body, color: color.ink },
  control: { fontFamily: font.bold },
  end: { height: space.fields },
});
