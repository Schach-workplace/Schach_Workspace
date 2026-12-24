// No drawing: follows NewExpense
// M11-T29.4: ask the guides. The answer comes only from the chosen published guides and always shows its sources.
import { useIsFocused } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { KnowledgeAnswer, KnowledgeAnswerInput } from "../../../../shared/knowledge/types";
import { useExecutionRead } from "../../execution";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { Card } from "../../ui/Card";
import { Field } from "../../ui/Field";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { SelectField } from "../../ui/SelectField";
import { color, space, text } from "../../ui/theme";
import { notAvailableText } from "../shell/accessRule";
import { PageFrame } from "../shell/PageFrame";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { useGuides } from "./useGuides";

/** The server refuses more. */
const MOST_GUIDES = 8;
const MOST_LETTERS = 1000;

export type GuideAnswerScreenProps = {
  onClose: () => void;
  onOpen: (id: string) => void;
};

export function GuideAnswerScreen({ onClose, onOpen }: GuideAnswerScreenProps) {
  const say = useMessage();
  const list = useGuides({ active: useIsFocused() });
  const [picked, setPicked] = useState<string[]>([]);
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<KnowledgeAnswerInput | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [tried, setTried] = useState(false);

  const published = (list.shown?.articles ?? []).filter(({ state }) => state === "published");
  // A chosen guide can go away while the page is open
  const chosen = picked.filter((id) => published.some((guide) => guide.id === id));
  const guidesError = !chosen.length
    ? "Choose the guides that may have the answer."
    : chosen.length > MOST_GUIDES
      ? `Choose at most ${MOST_GUIDES} guides. You have ${chosen.length}.`
      : "";
  const note = !chosen.length
    ? "Guides are missing"
    : guidesError
      ? "Too many guides"
      : question.trim()
        ? "The answer shows its sources"
        : "Question is missing";

  function ask() {
    if (guidesError || !question.trim()) {
      setTried(true);
      say({ kind: "missing", title: note, detail: guidesError || "Write what you want to know." });
      return;
    }
    setTried(false);
    setAsked({ articleIds: chosen, question: question.trim() });
  }

  function content() {
    if (list.status === "loading") return <Loading label="Loading the guides" />;
    if (list.status !== "ready")
      return (
        <ScreenState
          icon={list.status === "denied" ? icons.lock : icons.failed}
          title={list.status === "denied" ? "You cannot open the guides" : "We could not load the guides"}
          detail={
            list.status === "denied"
              ? "Your access may have changed. Try again, or ask the person who manages the company."
              : "Check your internet, then try again."
          }
          action={{ label: "Try again", icon: icons.retry, onPress: list.refresh }}
        />
      );
    if (!published.length)
      return (
        <ScreenState
          icon={icons.knowledge}
          title="No guides yet"
          detail="You can ask as soon as there is a published guide that you may read."
        />
      );
    return (
      <>
        <View style={styles.fields}>
          <SelectField
            label="Guides to look in"
            required
            icon={icons.knowledge}
            placeholder="Choose guides"
            value={
              chosen.length > 1
                ? `${chosen.length} guides`
                : published.find(({ id }) => id === chosen[0])?.title
            }
            help={`At most ${MOST_GUIDES}`}
            error={tried || chosen.length > MOST_GUIDES ? guidesError || undefined : undefined}
            onPress={() => setChoosing(true)}
          />
          <Field
            label="Your question"
            required
            multiline
            maxLength={MOST_LETTERS}
            value={question}
            onChangeText={(words) => {
              setQuestion(words);
              setAsked(null);
            }}
            error={tried && !question.trim() ? "Write what you want to know." : undefined}
            testID="guides-question"
          />
        </View>
        {asked ? (
          <Answer
            key={JSON.stringify(asked)}
            input={asked}
            versions={new Map(published.map(({ id, version }) => [id, version]))}
            onRefresh={list.refresh}
            onOpen={onOpen}
          />
        ) : null}
      </>
    );
  }

  return (
    <PageFrame
      page="/knowledge"
      title="Ask the guides"
      onBack={onClose}
      testID="guides-answer"
      strip={
        published.length ? (
          <ActionStrip aboveTabs note={note} noteIcon={icons.info}>
            <Button kind="primary" label="Ask" icon={icons.question} testID="guides-ask-send" onPress={ask} />
          </ActionStrip>
        ) : undefined
      }
    >
      {content()}
      <TaskChoiceSheet
        open={choosing}
        title="Guides to look in"
        intro={`Choose at most ${MOST_GUIDES}. The answer comes only from them.`}
        search="Find a guide"
        multiple
        choices={published.map(({ id, title }) => ({ id, label: title }))}
        value={chosen}
        onChange={(ids) => {
          setPicked(ids);
          setAsked(null);
        }}
        onClose={() => setChoosing(false)}
      />
    </PageFrame>
  );
}

/** Why there is no answer, in simple words. A reason of a newer server shows as it is. */
function reasonWords(reason = ""): string {
  if (!reason || reason.startsWith("No matching guidance"))
    return "There is no answer in these guides. Choose other guides, or ask with other words.";
  if (reason.startsWith("This retrieval cannot make"))
    return "The guides cannot decide about people, money, approvals or goals. Ask the person who is responsible.";
  return reason;
}

type AnswerProps = {
  input: KnowledgeAnswerInput;
  versions: ReadonlyMap<string, number>;
  onRefresh: () => void;
  onOpen: (id: string) => void;
};

function Answer({ input, versions, onRefresh, onOpen }: AnswerProps) {
  const read = useExecutionRead<KnowledgeAnswer>("/knowledge/answers", true, input);
  const { data, ready, denied, error, retry } = read;
  const askAgain = () => {
    onRefresh();
    retry();
  };
  if (!ready || !data)
    return error ? (
      <View style={styles.around}>
        <Notice
          kind="red"
          text={denied ? notAvailableText : error}
          action={{ label: "Try again", spokenLabel: "Try again, ask the guides", onPress: askAgain }}
        />
      </View>
    ) : (
      <Loading label="Looking in the guides" />
    );
  // The source is not the text any more that the answer was made from
  if (data.citations.some(({ id, version }) => versions.get(id) !== version))
    return (
      <View style={styles.around}>
        <Notice
          text="A guide changed after this answer, or you cannot read it any more."
          action={{ label: "Ask again", onPress: askAgain }}
        />
      </View>
    );
  if (data.abstained)
    return (
      <View style={styles.around}>
        <Notice icon={icons.question} text={reasonWords(data.reason)} />
      </View>
    );
  return (
    <>
      <SectionTitle title="Answer" />
      <View style={styles.answer}>
        <Card testID="guides-answer-text">
          <Text style={styles.words}>{data.answer}</Text>
        </Card>
      </View>
      <SectionTitle title="Sources" />
      {data.citations.map(({ id, title, excerpt }, at) => (
        <ListRow
          key={id}
          first={!at}
          lead={<IconBox icon={icons.knowledge} />}
          title={title}
          second={excerpt || undefined}
          spokenLabel={`Source ${at + 1}, ${title}`}
          testID="guides-source"
          onPress={() => onOpen(id)}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  fields: { paddingVertical: space.lg, paddingHorizontal: space.lg, gap: space.fields },
  around: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  answer: { paddingHorizontal: space.lg },
  words: { ...text.longText, color: color.ink },
});
