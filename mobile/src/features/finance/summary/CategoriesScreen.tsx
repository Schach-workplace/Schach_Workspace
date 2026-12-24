// No drawing: follows Projects
// M5-T08.3 (G-FIN-C22): the categories of expenses. A tap opens the sheet to change one.
import { useState } from "react";
import { FloatingButton } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { ScreenState } from "../../../ui/ScreenState";
import { hasMoneyRights } from "../../expenses/expenseRules";
import { keptForms } from "../../shell/keepForm";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { NativeExpenseCategory } from "../../shell/workspaceTypes";
import { CategorySheet, ColourDot } from "./CategorySheet";
import { categoryForm } from "./useBudgets";

const PAGE = { page: "/finance/categories", title: "Categories", offlineTitle: "Categories need internet" };

export function CategoriesScreen() {
  const w = useWorkspace();
  const work = w.work?.company.id === w.company ? w.work : null;
  if (!work)
    return (
      <PageFrame {...PAGE}>
        <Loading label="Loading the categories" />
      </PageFrame>
    );
  if (!hasMoneyRights(work.me.role))
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={icons.lock}
          title="You cannot change categories"
          detail="Only your finance team and admins can do this."
        />
      </PageFrame>
    );
  return (
    <Categories key={[w.company, w.session?.user.id, w.policyEpoch].join(":")} categories={work.expenseCategories} />
  );
}

const wordsOf = ({ active, receiptRequired }: NativeExpenseCategory) =>
  [receiptRequired ? "Needs a receipt" : "Needs no receipt", active ? "" : "Not used any more"].filter(Boolean).join(", ");

function Categories({ categories }: { categories: readonly NativeExpenseCategory[] }) {
  const w = useWorkspace();
  const say = useMessage();
  // round: each opening is a new form
  const [sheet, setSheet] = useState<{ open: boolean; id?: string; round: number }>({ open: false, round: 0 });
  const [refreshing, setRefreshing] = useState(false);
  const show = (id?: string) => setSheet(({ round }) => ({ open: true, id, round: round + 1 }));

  async function reload() {
    setRefreshing(true);
    try {
      await w.refresh("finance");
      return true;
    } catch {
      say({ kind: "failed", title: "The categories did not load", detail: "Check your internet, then try again." });
      return false;
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <PageFrame
      {...PAGE}
      onRefresh={() => void reload()}
      refreshing={refreshing}
      testID="categories"
      floating={
        <FloatingButton
          main={{ label: "New category", icon: icons.add, testID: "category-new", onPress: () => show() }}
        />
      }
    >
      {categories.length ? (
        categories.map((one, index) => (
          <ListRow
            key={one.id}
            first={index === 0}
            title={one.name}
            lead={<ColourDot hex={categoryColour(one)} />}
            second={wordsOf(one)}
            spokenLabel={`${one.name}, ${wordsOf(one)}`}
            testID="category-row"
            onPress={() => show(one.id)}
          />
        ))
      ) : (
        <ScreenState
          icon={icons.tag}
          title="No categories yet"
          detail="Add a category, so that people can send expenses."
        />
      )}
      <CategorySheet
        key={sheet.round}
        open={sheet.open}
        category={categories.find(({ id }) => id === sheet.id)}
        onClose={() => setSheet((old) => ({ ...old, open: false }))}
        onLoadAgain={() => {
          const { id } = sheet;
          void reload().then((loaded) => {
            if (!loaded) return;
            keptForms.drop(categoryForm(id));
            show(id);
          });
        }}
      />
    </PageFrame>
  );
}

const categoryColour = ({ color }: NativeExpenseCategory) => color ?? "transparent";
