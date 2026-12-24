// M10-T04.1 and .2: reads the alert settings, saves one switch at a time, and pauses all companies of the person.
import { useEffect, useMemo, useRef, useState } from "react";
import { dndUntil } from "../../../../../shared/communication/notifications";
import { client } from "../../../client";
import { setRealtimeDnd } from "../../../realtime";
import { useMessage } from "../../../ui/Message";
import { notSentMessage } from "../../shell/keepForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import {
  loadPauses,
  loadPhoneSettings,
  savePause,
  savePhoneSettings,
  type Company,
  type CompanyPause,
  type PhoneSettings,
  type PhoneSwitch,
} from "./notifySettingsApi";

export type PauseChoice = "off" | "1" | "8" | "open";
const MINUTES: Partial<Record<PauseChoice, number>> = { "1": 60, "8": 480 };
const LONGEST_TIMER = 2 ** 31 - 1;

export type PauseView = {
  choice: PauseChoice | "other"; // other: paused before, and the server only knows the end
  until?: string;
  only: string[]; // paused in these companies and not in the others
};
type Picked = { until?: string; choice: PauseChoice };

export function pauseView(pauses: readonly CompanyPause[], company: string, picked?: Picked): PauseView {
  const on = pauses.filter(({ dnd }) => dnd.active);
  const first = on.find(({ id }) => id === company) ?? on[0];
  if (!first) return { choice: "off", only: [] };
  const { until } = first.dnd;
  return {
    choice: !until ? "open" : picked?.until === until ? picked.choice : "other",
    until,
    only: on.length < pauses.length ? on.map(({ name }) => name) : [],
  };
}

type Loaded = {
  pauses: CompanyPause[];
  // null: this server cannot say it. "noPhone": the phone has no number on the server yet
  settings: PhoneSettings | null | "noPhone";
};

/** Give the page a key with company, person and access, so that nothing of before can stay. */
export function useNotifySettings(connected: () => boolean) {
  const { company, device, foreground, session } = useWorkspace();
  const say = useMessage();
  // The session is read again every few seconds: only another list of companies counts
  const companyKey = JSON.stringify((session?.companies ?? []).map(({ id, name }) => ({ id, name })));
  const companies = useMemo(() => JSON.parse(companyKey) as Company[], [companyKey]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<readonly PhoneSwitch[]>([]);
  const [pausing, setPausing] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  const pending = useRef(new Set<string>());
  const reading = useRef(0); // a change makes an older reading worthless
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!foreground || !companies.length) return;
    const mine = ++reading.current;
    void Promise.all([
      loadPauses(companies),
      device ? loadPhoneSettings(company, device) : ("noPhone" as const),
    ]).then(
      ([pauses, settings]) => {
        if (mine !== reading.current) return;
        setLoaded({ pauses, settings });
        setFailed(false);
      },
      () => {
        if (mine === reading.current) setFailed(true);
      },
    );
    return () => {
      if (mine === reading.current) reading.current++;
    };
  }, [company, companies, device, foreground, attempt]);

  const pause = pauseView(loaded?.pauses ?? [], company, picked);
  const { until } = pause;
  useEffect(() => {
    const wait = Date.parse(until ?? "") - Date.now();
    if (!(wait > 0 && wait < LONGEST_TIMER)) return;
    const timer = setTimeout(() => setAttempt((old) => old + 1), wait + 1000);
    return () => clearTimeout(timer);
  }, [until]);

  const settings = loaded?.settings;
  const show = (name: PhoneSwitch, value: boolean) =>
    setLoaded((old) =>
      old?.settings && old.settings !== "noPhone" ? { ...old, settings: { ...old.settings, [name]: value } } : old,
    );

  async function change(name: PhoneSwitch, value: boolean) {
    if (pending.current.has(name)) return;
    pending.current.add(name);
    reading.current++;
    const { generation } = client;
    setSaving((old) => [...old, name]);
    show(name, value);
    try {
      await savePhoneSettings(company, device, { [name]: value });
    } catch (error) {
      // After a trip to the background the page reads again, and that answer is the right one
      if (!alive.current || generation !== client.generation) return;
      show(name, !value);
      say(
        notSentMessage(error, {
          title: "Your change was not saved",
          connected: connected(),
          tryAgain: () => void change(name, value),
        }),
      );
    } finally {
      pending.current.delete(name);
      if (alive.current) setSaving((old) => old.filter((one) => one !== name));
    }
  }

  async function savePauseIn(targets: readonly Company[], choice: PauseChoice, end?: string) {
    if (pending.current.has("pause")) return;
    pending.current.add("pause");
    reading.current++;
    const { generation } = client;
    setPausing(true);
    const paused = choice !== "off";
    const answer = await savePause(targets, paused, end);
    pending.current.delete("pause");
    if (alive.current) setPausing(false);
    if (!alive.current || generation !== client.generation) return;
    const { done } = answer;
    setLoaded((old) => old && { ...old, pauses: old.pauses.map((one) => done.find(({ id }) => id === one.id) ?? one) });
    if (done[0]) setPicked({ until: done[0].dnd.until, choice });
    const here = done.find(({ id }) => id === company);
    if (here) setRealtimeDnd(company, here.dnd.active);

    const [first] = answer.failed;
    if (!first) return;
    const title = paused ? "Alerts are not paused" : "The pause did not end";
    const message = notSentMessage(first.error, {
      title,
      connected: connected(),
      tryAgain: () => void savePauseIn(answer.failed, choice, end),
    });
    if (companies.length < 2) return say(message);
    const names = answer.failed.map(({ name }) => name).join(", ");
    say({
      ...message,
      title: `${paused ? "Not paused" : "Still paused"} in ${names}`,
      detail: [message.title === title ? "" : `${message.title}.`, message.detail].filter(Boolean).join(" ") || undefined,
    });
  }

  return {
    status: loaded ? ("ready" as const) : failed ? ("failed" as const) : ("loading" as const),
    readAgain: () => {
      setFailed(false);
      setAttempt((old) => old + 1);
    },
    settings: settings === "noPhone" ? undefined : settings,
    noPhone: settings === "noPhone",
    saving,
    change: (name: PhoneSwitch, value: boolean) => void change(name, value),
    pause,
    pausing,
    setPause: (choice: PauseChoice) => {
      const minutes = MINUTES[choice];
      void savePauseIn(companies, choice, minutes ? dndUntil(minutes) : undefined);
    },
  };
}
