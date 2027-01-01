// M8-T14.1: transcripts of calls: the lists, the lines of one, correcting, deleting, and the switch of the company.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  captionErrorText,
  type CaptionApi,
  type CaptionSettings,
  type TranscriptLine,
} from "../../../../../shared/communication/callCaptions";
import { client } from "../../../client";
import { accessEnded, problemOf, type Problem } from "./access";

export interface Loaded<T> {
  data: T | null;
  loading: boolean;
  /** The last read did not work. The data from before stays, unless the access has ended. */
  problem: Problem | null;
  unavailable: boolean;
}

/** Reads now, and again when `version` grows. Only the newest answer of the same person counts. */
export function useRead<T>(read: () => Promise<T>, version: number, active = true) {
  const [state, setState] = useState<Loaded<T>>({ data: null, loading: true, problem: null, unavailable: false });
  const sequence = useRef(0);
  async function load(): Promise<void> {
    const mine = ++sequence.current;
    const { generation } = client;
    const current = () => mine === sequence.current && generation === client.generation;
    try {
      const data = await read();
      if (current()) setState({ data, loading: false, problem: null, unavailable: false });
    } catch (error) {
      if (!current()) return;
      const ended = accessEnded(error);
      const problem = { ...problemOf(error), words: captionErrorText(error) };
      setState(({ data }) => ({ data: ended ? null : data, loading: false, problem, unavailable: ended }));
    }
  }
  const start = useEffectEvent(() => void load());
  useEffect(() => {
    if (!active) return;
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) start();
    });
    return () => {
      waits = false;
      sequence.current += 1;
    };
  }, [version, active]);
  return {
    ...state,
    load,
    retry: () => {
      setState((old) => ({ ...old, loading: true, problem: null }));
      void load();
    },
  };
}

async function allLines(api: CaptionApi, id: string): Promise<TranscriptLine[]> {
  const lines: TranscriptLine[] = [];
  for (let after = 0; ; ) {
    const page = await api.transcript(id, after);
    lines.push(...page.segments);
    if (page.next <= after) return lines;
    after = page.next;
  }
}

export function useTranscript(api: CaptionApi, id: string, version: number) {
  const { load, ...read } = useRead(() => allLines(api, id), version);
  return {
    ...read,
    /** "" when it worked, otherwise what went wrong. The lines are read again in both cases. */
    async correct(line: TranscriptLine, words: string): Promise<string> {
      let wrong = "";
      try {
        await api.correct(id, line, words);
      } catch (error) {
        wrong = captionErrorText(error);
      }
      await load();
      return wrong;
    },
    async remove(): Promise<string> {
      try {
        await api.remove(id);
        return "";
      } catch (error) {
        return captionErrorText(error);
      }
    },
  };
}

/** null for everybody who is not an owner or admin: the server refuses them. */
export function useCaptionSettings(api: CaptionApi) {
  const [settings, setSettings] = useState<CaptionSettings | null>(null);
  const [saving, setSaving] = useState<"" | "captions" | "minutes">("");
  const [problem, setProblem] = useState("");
  async function save(what: "captions" | "minutes", send: () => Promise<CaptionSettings>) {
    setSaving(what);
    setProblem("");
    try {
      const next = await send();
      // One switch never takes the other one away
      setSettings((old) => ({ ...old, ...next }));
    } catch (error) {
      setProblem(captionErrorText(error));
    } finally {
      setSaving("");
    }
  }
  useEffect(() => {
    let live = true;
    api.settings().then(
      (value) => {
        if (live) setSettings(value);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api]);
  return {
    settings,
    saving,
    problem,
    change: (enabled: boolean) => save("captions", () => api.saveSettings(enabled)),
    changeMinutes: (enabled: boolean) => save("minutes", () => api.saveMinutes(enabled)),
  };
}
