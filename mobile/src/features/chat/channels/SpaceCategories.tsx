// M7-T17.4: the categories of a space: add, new name, order, delete. Each change is sent at once.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  categoryDeletePath,
  categorySwap,
  spaceCategoriesPath,
  spaceCategoryPath,
  type NavCategory,
} from "../../../../../shared/communication/spaces";
import { client } from "../../../client";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { color, space as gap, text } from "../../../ui/theme";
import { failedMessage, isConflict, useSend } from "../settings/sending";
import type { SpaceState } from "./useSpace";

export type SpaceCategoriesProps = { spaceId: string; data: SpaceState };

type Step = "menu" | "name" | "delete";

export function SpaceCategories({ spaceId, data }: SpaceCategoriesProps) {
  const say = useMessage();
  const { busy, send } = useSend();
  const [open, setOpen] = useState<{ step: Step; category?: NavCategory } | null>(null); // without it: a new one
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const { categories } = data;
  const category = open?.category;
  const index = categories.findIndex(({ id }) => id === category?.id);

  async function change(done: string, task: () => Promise<unknown>) {
    const answer = await send("category", task);
    if (!answer) return;
    setOpen(null);
    if (answer.ok) say({ kind: "done", title: done });
    else if (isConflict(answer.error))
      say({ kind: "failed", title: "Someone changed the categories", detail: "This is the new state. Try once more." });
    else say(failedMessage(answer.error, "Not saved"));
    await data.reload();
  }
  function edit(one?: NavCategory) {
    setName(one?.name ?? "");
    setTried(false);
    setOpen({ step: "name", category: one });
  }
  function saveName() {
    const next = name.trim();
    if (!next) {
      setTried(true);
      return;
    }
    void change(category ? "Name changed" : "Category added", () =>
      category
        ? client.request(data.root + spaceCategoryPath(spaceId, category.id), "PATCH", {
            expectedVersion: category.version ?? 1,
            name: next,
          })
        : client.request(data.root + spaceCategoriesPath(spaceId), "POST", { name: next }),
    );
  }
  const move = (delta: -1 | 1) =>
    change("Order changed", async () => {
      for (const { path, body } of categorySwap(spaceId, categories, index, delta))
        await client.request(data.root + path, "PATCH", body);
    });

  return (
    <>
      <SectionTitle title="Categories" />
      {categories.length ? (
        categories.map((one, at) => (
          <ListRow key={one.id} first={!at} title={one.name} onPress={() => setOpen({ step: "menu", category: one })} />
        ))
      ) : (
        <Text style={styles.empty}>No categories yet. They sort the channels of this space.</Text>
      )}
      <View style={styles.part}>
        <Button
          label="Add a category"
          icon={icons.add}
          style={styles.left}
          testID="space-add-category"
          onPress={() => edit()}
        />
      </View>

      <Sheet
        open={open?.step === "menu"}
        title={category?.name ?? "Category"}
        onClose={() => setOpen(null)}
        busy={!!busy}
      >
        <MenuRow icon={icons.edit} label="Change the name" onPress={() => edit(category)} />
        {index > 0 ? <MenuRow icon={icons.collapse} label="Move up" onPress={() => void move(-1)} /> : null}
        {index >= 0 && index < categories.length - 1 ? (
          <MenuRow icon={icons.expand} label="Move down" onPress={() => void move(1)} />
        ) : null}
        <MenuRow
          icon={icons.remove}
          label="Delete category"
          detail="Its channels stay in the space"
          danger
          onPress={() => setOpen({ step: "delete", category })}
        />
      </Sheet>
      <Sheet
        open={open?.step === "name"}
        title={category ? "Change the name" : "New category"}
        onClose={() => setOpen(null)}
        busy={!!busy}
        actions={
          <Button
            label="Save category"
            kind="primary"
            icon={icons.check}
            busy={!!busy}
            busyLabel="Saving…"
            onPress={saveName}
          />
        }
      >
        <View style={styles.part}>
          <Field
            label="Category name"
            required
            maxLength={80}
            value={name}
            onChangeText={setName}
            error={tried && !name.trim() ? "Give the category a name." : undefined}
            testID="category-name"
          />
        </View>
      </Sheet>
      <ConfirmSheet
        open={open?.step === "delete"}
        title={`Delete ${category?.name ?? "this category"}?`}
        detail="Its channels stay in the space, without a category."
        confirmLabel="Delete category"
        danger
        final
        busy={!!busy}
        busyLabel="Deleting…"
        onConfirm={() => {
          if (category)
            void change("Category deleted", () =>
              client.request(data.root + categoryDeletePath(spaceId, category), "DELETE"),
            );
        }}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  part: { paddingVertical: gap.md, paddingHorizontal: gap.lg },
  left: { alignSelf: "flex-start" },
  empty: { ...text.meta, color: color.sub, paddingHorizontal: gap.lg },
});
