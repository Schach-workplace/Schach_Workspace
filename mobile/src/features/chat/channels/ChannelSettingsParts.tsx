// M7-T17.2: the parts of a channel that the form for a new one and the settings of an old one share.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { NavCategory, NavSpace } from "../../../../../shared/communication/spaces";
import { MAX_FORUM_TAG_LENGTH, MAX_FORUM_TAGS } from "../../../../../shared/communication/threads";
import { Card } from "../../../ui/Card";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { OnOff } from "../../../ui/OnOff";
import { SelectField } from "../../../ui/SelectField";
import { space } from "../../../ui/theme";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";

export type ForumFieldsProps = {
  on: boolean;
  onChange: (on: boolean) => void;
  tags: string;
  onTags: (tags: string) => void;
  error?: string;
};

export function ForumFields({ on, onChange, tags, onTags, error }: ForumFieldsProps) {
  return (
    <View style={styles.fields}>
      <Card flush>
        <OnOff
          inCard
          label="Every message is a topic"
          detail={on ? "People answer inside the topic" : "Messages stand one after the other"}
          value={on}
          onChange={onChange}
        />
      </Card>
      {on ? (
        <Field
          label="Tags for topics"
          help={`Put a comma between them: question, idea. Up to ${MAX_FORUM_TAGS} tags of ${MAX_FORUM_TAG_LENGTH} letters.`}
          error={error}
          maxLength={600}
          value={tags}
          onChangeText={onTags}
          testID="channel-tags"
        />
      ) : null}
    </View>
  );
}

export type PlaceFieldsProps = {
  spaces: readonly NavSpace[];
  categories: readonly NavCategory[]; // of the chosen space
  spaceId: string; // "" is no space
  categoryId: string;
  onSpace: (id: string) => void;
  onCategory: (id: string) => void;
};

/** Where the channel stands in the list of chats. */
export function PlaceFields({ spaces, categories, spaceId, categoryId, onSpace, onCategory }: PlaceFieldsProps) {
  const [choosing, setChoosing] = useState<"space" | "category" | null>(null);
  if (!spaces.length) return null;
  const close = () => setChoosing(null);
  return (
    <View style={styles.fields}>
      <SelectField
        label="Space"
        icon={icons.links}
        value={spaceId ? (spaces.find(({ id }) => id === spaceId)?.name ?? "A space you do not see") : "No space"}
        onPress={() => setChoosing("space")}
      />
      {spaceId && categories.length ? (
        <SelectField
          label="Category"
          icon={icons.tag}
          value={categories.find(({ id }) => id === categoryId)?.name ?? "No category"}
          onPress={() => setChoosing("category")}
        />
      ) : null}
      <TaskChoiceSheet
        open={choosing === "space"}
        title="Space"
        search="Find a space"
        none="No space"
        choices={spaces.map(({ id, name }) => ({ id, label: name }))}
        value={spaceId ? [spaceId] : []}
        onChange={([id = ""]) => onSpace(id)}
        onClose={close}
      />
      <TaskChoiceSheet
        open={choosing === "category"}
        title="Category"
        search="Find a category"
        none="No category"
        choices={categories.map(({ id, name }) => ({ id, label: name }))}
        value={categoryId ? [categoryId] : []}
        onChange={([id = ""]) => onCategory(id)}
        onClose={close}
      />
    </View>
  );
}

const styles = StyleSheet.create({ fields: { gap: space.fields } });
