// No drawing: follows Projects
// M11-T14.2 (G-PEOPLE-06): the list of the presets. Address: /people/presets, and ?id=new or ?id=<preset> for the form.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { usePeopleRead, type PeoplePreset } from "../../../people";
import { FloatingButton, FLOATING_SPACE } from "../../../ui/FloatingButton";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../../ui/loadMore";
import { ScreenState } from "../../../ui/ScreenState";
import { StatusWord } from "../../../ui/StatusWord";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { roleName } from "../add/AccessFields";
import { LeaderPage } from "../add/LeaderPage";
import { PresetForm } from "./PresetForm";

const PAGE = { page: "/people/presets", title: "Presets", offlineTitle: "Presets need internet" };
export const NEW_PRESET = "new";

export type PresetsScreenProps = { id?: string }; // "new" or a preset: the form. Without it: the list

export function PresetsScreen({ id }: PresetsScreenProps) {
  return (
    <LeaderPage {...PAGE}>
      {(work) =>
        id ? <PresetForm key={id} presetId={id === NEW_PRESET ? "" : id} work={work} /> : <PresetList />
      }
    </LeaderPage>
  );
}

function PresetList() {
  const { company } = useWorkspace();
  const list = usePeopleRead<{ items: PeoplePreset[] }>("/people/presets");
  const [known, setKnown] = useState(list.data?.items);
  if (list.data && list.data.items !== known) setKnown(list.data.items);
  const open = (id: string) => router.push({ pathname: "/people/presets", params: { company, id } });
  // The ones to use first
  const rows = known && [...known].sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name));
  const steps = useRowsInSteps(rows ?? []);

  return (
    <PageFrame
      {...PAGE}
      testID="presets"
      floating={
        rows && !list.error ? (
          <FloatingButton
            main={{ label: "New preset", icon: icons.add, testID: "preset-new", onPress: () => open(NEW_PRESET) }}
          />
        ) : undefined
      }
    >
      {list.error ? (
        <ScreenState
          icon={list.denied ? icons.lock : icons.failed}
          title={list.denied ? "You cannot see the presets" : "We could not load the presets"}
          detail={list.denied ? "Your access may have changed." : "Check your internet, then try again."}
          action={{ label: "Try again", icon: icons.retry, onPress: list.retry }}
        />
      ) : !rows ? (
        <Loading label="Loading the presets" />
      ) : rows.length ? (
        <View style={styles.list}>
          {steps.rows.map(({ id, name, membership, archived }, index) => (
            <ListRow
              key={id}
              title={name}
              second={roleName(membership.role)}
              lead={<IconBox icon={icons.template} />}
              trail={archived ? <StatusWord of="archived" withIcon /> : undefined}
              spokenLabel={[name, roleName(membership.role), archived && "Archived"].filter(Boolean).join(", ")}
              first={index === 0}
              testID="preset-row"
              onPress={() => open(id)}
            />
          ))}
          <LoadMore more={steps.more} load={steps.showMore} testID="presets-more" />
        </View>
      ) : (
        <ScreenState
          icon={icons.template}
          title="No presets yet"
          detail="A preset keeps the access and the first tasks for new people, so you fill them in once."
        />
      )}
    </PageFrame>
  );
}

const styles = StyleSheet.create({ list: { paddingBottom: FLOATING_SPACE } });
