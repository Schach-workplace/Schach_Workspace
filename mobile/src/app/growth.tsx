// M11-T30: Development (features/development/DevelopmentScreen.tsx) with its forms.
import { Redirect, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { DevelopmentScreen } from "../features/development/DevelopmentScreen";
import type { DevelopmentForm } from "../features/development/useDevelopment";
import { PageFrame } from "../features/shell/PageFrame";
import { Loading } from "../ui/Loading";
import { useMessage } from "../ui/Message";
import { useWorkspace } from "../features/shell/WorkspaceProvider";

export default function DevelopmentRoute() {
  const w = useWorkspace();
  const say = useMessage();
  const p = useLocalSearchParams<{ company: string }>();
  // Both belong to one person in one company. A form also closes when the access changes, for example after another
  // mentor was saved
  const [chosen, setChosen] = useState({ who: "", plan: "" });
  const [open, setOpen] = useState<{ access: string; form: DevelopmentForm } | null>(null);
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  if (!focused) return null;
  if (w.restoring) return <Loading label="Checking your session" />;
  if (!w.session) return <Redirect href="/login" />;
  if (p.company !== w.company) return <Redirect href="/(tabs)/more" />;
  if (!w.foreground || !w.work)
    return (
      <PageFrame page="/growth" title="Development">
        <Loading label="Checking your access" />
      </PageFrame>
    );

  const who = [w.company, w.session.user.id].join(":");
  const access = [who, w.policyEpoch, w.work.readBasis].join(":");
  const choose = (plan: string) => setChosen({ who, plan });
  const form = open?.access === access ? open.form : null;
  return (
    <DevelopmentScreen
      key={access}
      chosen={chosen.who === who ? chosen.plan : ""}
      onChoose={choose}
      form={form}
      onForm={(next) => {
        // The plan of the form stays the shown one, also when a newer plan comes
        if (next.kind !== "new") choose(next.plan);
        setOpen({ access, form: next });
      }}
      onCloseForm={() => setOpen(null)}
      onCommitted={(plan) => {
        choose(plan);
        setOpen(null);
        say({ kind: "done", title: form?.kind === "feedback" ? "Feedback sent" : "Plan saved" });
      }}
    />
  );
}
