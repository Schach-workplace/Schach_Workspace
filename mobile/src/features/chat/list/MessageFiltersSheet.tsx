import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { Button } from "../../../ui/Button";
import { DateChoice } from "../../../ui/DateChoice";
import { FilterChip } from "../../../ui/FilterChip";
import { icons } from "../../../ui/icons";
import { PersonPicker } from "../../../ui/PersonPicker";
import { RadioRow } from "../../../ui/RadioRow";
import { SearchField } from "../../../ui/SearchField";
import { SelectField } from "../../../ui/SelectField";
import { Sheet } from "../../../ui/Sheet";
import { space } from "../../../ui/theme";
import { chatsByName, type AnyChat } from "./chatRows";
import { noMessageFilters, type MessageFilters } from "./messageFilters";

export type MessageFiltersSheetProps = {
  open: boolean;
  onClose: () => void;
  filters: MessageFilters;
  onChange: (filters: MessageFilters) => void; // at once: the results behind the sheet follow
  people: readonly { id: string; name: string; title?: string }[];
  chats: readonly AnyChat[];
  timeZone: string;
};

// G-CHAT-C25: person, chat, has a file and date.
export function MessageFiltersSheet({ open, onClose, filters, onChange, people, chats, timeZone }: MessageFiltersSheetProps) {
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState("");
  const nameOf = (chat: AnyChat) => conversationDisplayName(chat, people);
  const chosen = chats.find(({ id }) => id === filters.chatId);
  const choose = (chatId: string) => {
    onChange({ ...filters, chatId });
    setChoosing(false);
    setSearch("");
  };
  return (
    <>
      <Sheet
        open={open}
        title="Filter messages"
        onClose={onClose}
        actions={
          <>
            <Button
              label="Clear"
              icon={icons.close}
              spokenLabel="Clear all filters"
              onPress={() => {
                onChange(noMessageFilters);
                onClose();
              }}
            />
            <Button
              label="Show messages"
              kind="primary"
              icon={icons.check}
              testID="chat-filters-show"
              onPress={onClose}
            />
          </>
        }
      >
        <View style={styles.body}>
          <PersonPicker
            label="Person"
            placeholder="Anyone"
            none="Anyone"
            icon={icons.person}
            people={people.map(({ id, name, title }) => ({ id, name, detail: title }))}
            value={filters.personId ? [filters.personId] : []}
            onChange={([personId = ""]) => onChange({ ...filters, personId })}
          />
          <SelectField
            label="Chat"
            placeholder="All chats"
            icon={icons.chat}
            value={filters.chatId ? (chosen ? nameOf(chosen) : "This chat") : undefined}
            onPress={() => setChoosing(true)}
          />
          <DateChoice
            label="Date"
            days="back"
            timeZone={timeZone}
            value={filters.day}
            // The chosen day again: any day
            onChange={(day) => onChange({ ...filters, day: day === filters.day ? "" : day })}
          />
          <View style={styles.chips}>
            <FilterChip
              label="Has a file"
              icon={icons.attach}
              on={filters.hasFile}
              onPress={() => onChange({ ...filters, hasFile: !filters.hasFile })}
            />
          </View>
        </View>
      </Sheet>
      <Sheet open={open && choosing} title="Choose a chat" onClose={() => setChoosing(false)}>
        <View style={styles.search}>
          <SearchField label="Find a chat" value={search} onChange={setSearch} />
        </View>
        <View accessibilityRole="radiogroup" accessibilityLabel="Chat">
          <RadioRow label="All chats" selected={!filters.chatId} onPress={() => choose("")} />
          {(search.trim() ? chatsByName(chats, search, people) : chats).map((chat) => (
            <RadioRow
              key={chat.id}
              label={nameOf(chat)}
              selected={chat.id === filters.chatId}
              onPress={() => choose(chat.id)}
            />
          ))}
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.fields },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  search: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
