import { useState } from "react";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { PersonList, type PickPerson } from "../../../ui/PersonPicker";
import { Sheet } from "../../../ui/Sheet";

export type AddPeopleSheetProps = {
  open: boolean;
  people: readonly PickPerson[]; // who is not in the chat yet
  busy?: boolean;
  error?: string;
  onAdd: (ids: string[]) => void;
  onClose: () => void;
};

// M7-T13.2: people join as members. Their role is changed with a tap on the person
export function AddPeopleSheet({ open, people, busy = false, error, onAdd, onClose }: AddPeopleSheetProps) {
  const [ids, setIds] = useState<string[]>([]);
  const [missing, setMissing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setIds([]); // opened again: nobody is chosen
      setMissing(false);
    }
  }
  return (
    <Sheet
      open={open}
      title="Add people"
      onClose={onClose}
      busy={busy}
      error={error || (missing && !ids.length ? "Choose at least one person." : undefined)}
      actions={
        people.length ? (
          <Button
            kind="primary"
            label={ids.length > 1 ? `Add ${ids.length} people` : "Add"}
            icon={icons.invite}
            busy={busy}
            busyLabel="Adding…"
            onPress={() => (ids.length ? onAdd(ids) : setMissing(true))}
            testID="add-people-done"
          />
        ) : undefined
      }
    >
      <PersonList people={people} value={ids} multiple onChange={setIds} />
    </Sheet>
  );
}
