// M7-T17.4: the people of a space. Each change is sent at once.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { spaceMembersPath } from "../../../../../shared/communication/spaces";
import { client } from "../../../client";
import { Avatar } from "../../../ui/Avatar";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { PersonPicker } from "../../../ui/PersonPicker";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { avatar, color, space as gap, text } from "../../../ui/theme";
import { useEverybody } from "../../meetings/useCompanyPeople";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { failedMessage, useSend } from "../settings/sending";
import type { SpaceMember, SpaceState } from "./useSpace";

export type SpacePeopleProps = { spaceId: string; data: SpaceState };

export function SpacePeople({ spaceId, data }: SpacePeopleProps) {
  const { company, work } = useWorkspace();
  const say = useMessage();
  const { busy, send } = useSend();
  const [open, setOpen] = useState<SpaceMember | null>(null);
  const { people } = useEverybody(company, work?.people);
  const known = [...(work?.people ?? []), ...people]; // also who left the company
  const nameOf = ({ userId, displayName }: SpaceMember) =>
    displayName || known.find(({ id }) => id === userId)?.name || "Somebody";
  const inside = new Set(data.members.map(({ userId }) => userId));

  async function change(userId: string, role: SpaceMember["role"], active: boolean, done: string) {
    const answer = await send("person", () =>
      client.request(data.root + spaceMembersPath(spaceId), "POST", { userId, role, active }),
    );
    if (!answer) return;
    setOpen(null);
    if (answer.ok) say({ kind: "done", title: done });
    else say(failedMessage(answer.error, "Not saved"));
    await data.reload();
  }

  return (
    <>
      <SectionTitle title="People" />
      {data.members.length ? (
        data.members.map((member, index) => (
          <ListRow
            key={member.userId}
            first={!index}
            title={nameOf(member)}
            second={member.role === "manager" ? "Manager" : "Member"}
            lead={<Avatar decorative person={{ id: member.userId, name: nameOf(member) }} size={avatar.row} />}
            onPress={() => setOpen(member)}
          />
        ))
      ) : (
        <Text style={styles.empty}>Nobody yet.</Text>
      )}
      <View style={styles.part}>
        <PersonPicker
          label="Add a person"
          icon={icons.invite}
          people={people
            .filter(({ id }) => !inside.has(id))
            .map(({ id, name, title }) => ({ id, name, detail: title || undefined }))}
          value={[]}
          onChange={([id]) => {
            if (id) void change(id, "member", true, "Person added");
          }}
        />
      </View>
      <Sheet open={!!open} title={open ? nameOf(open) : ""} onClose={() => setOpen(null)} busy={!!busy}>
        {open?.role === "member" ? (
          <MenuRow
            icon={icons.reviewer}
            label="Make manager"
            detail="Can change the space, its people and its channels"
            onPress={() => void change(open.userId, "manager", true, "Manager now")}
          />
        ) : (
          <MenuRow
            icon={icons.person}
            label="Make member"
            detail="Can make channels in this space, but not change it"
            onPress={() => open && void change(open.userId, "member", true, "Member now")}
          />
        )}
        <MenuRow
          icon={icons.removedPerson}
          label="Take out of the space"
          detail="The channels of this person stay as they are"
          danger
          onPress={() => open && void change(open.userId, open.role, false, "Person taken out")}
        />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  part: { paddingVertical: gap.md, paddingHorizontal: gap.lg },
  empty: { ...text.meta, color: color.sub, paddingHorizontal: gap.lg },
});
