// M11-T09.3 (G-PEOPLE-C07): what a person can do from People. "Add" is for the company leaders, the three dots are for
// everyone. Every row opens a page.
import { router } from "expo-router";
import { icons } from "../../ui/icons";
import { MenuRow } from "../../ui/MenuRow";
import { Sheet } from "../../ui/Sheet";
import type { PeopleList } from "./usePeopleList";

export type PeopleMenu = "add" | "more";

export type PeopleMenuSheetProps = {
  menu: PeopleMenu | null; // which one is open
  onClose: () => void;
  company: string;
  bulkImport: boolean; // the server allows a file with many people
  list: Pick<PeopleList, "leader">;
};

type Page =
  | "/people/onboard"
  | "/people/invite"
  | "/people/import"
  | "/people/presets"
  | "/people/reviews"
  | "/people/departments"
  | "/company/chat-rules";

export function PeopleMenuSheet({ menu, onClose, company, bulkImport, list }: PeopleMenuSheetProps) {
  const { leader } = list;

  const go = (pathname: Page) => {
    onClose();
    router.push({ pathname, params: { company } });
  };

  return (
    <>
      <Sheet open={menu === "add" && leader} title="Add people" onClose={onClose}>
        <MenuRow
          icon={icons.invite}
          label="Add a person"
          detail="Name, access and first tasks"
          testID="people-add-person"
          onPress={() => go("/people/onboard")}
        />
        <MenuRow
          icon={icons.email}
          label="Invite by email"
          detail="They join when they accept"
          testID="people-invite"
          onPress={() => go("/people/invite")}
        />
        {bulkImport ? (
          <MenuRow
            icon={icons.sheetFile}
            label="Add many people"
            detail="From a file"
            testID="people-import"
            onPress={() => go("/people/import")}
          />
        ) : null}
        <MenuRow
          icon={icons.template}
          label="Presets"
          detail="Ready settings for new people"
          testID="people-presets"
          onPress={() => go("/people/presets")}
        />
        <MenuRow
          icon={icons.security}
          label="Access review"
          detail="Check who can do what"
          testID="people-reviews"
          onPress={() => go("/people/reviews")}
        />
      </Sheet>
      <Sheet open={menu === "more"} title="More for people" onClose={onClose}>
        <MenuRow
          icon={icons.place}
          label="Departments"
          testID="people-departments"
          onPress={() => go("/people/departments")}
        />
        <MenuRow
          icon={icons.links}
          label="Reporting lines"
          detail="Who reports to whom"
          testID="people-reporting"
          onPress={() => {
            onClose();
            router.push({ pathname: "/people/departments", params: { company, show: "reporting" } });
          }}
        />
        {leader ? (
          <MenuRow
            icon={icons.chat}
            label="Chat and recording rules"
            testID="people-chat-rules"
            onPress={() => go("/company/chat-rules")}
          />
        ) : null}
      </Sheet>
    </>
  );
}
