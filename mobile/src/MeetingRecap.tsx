// Connect 2.0 T046: the recap of one call, the same flow as the web client
// (frontend/src/communication/MeetingRecap.tsx) on the shared model: choose
// transcript segments, review the local draft, approve, create each task.
// Nothing is shared and no task exists before the person approves.
import { useEffect, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import { Box, Pressable, Text, TextInput } from "./GluestackUI";
import { Action, Sheet, ui } from "./ConnectUI";
import PersonPicker from "./PersonPicker";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import { metrics, space } from "./mobileTheme";
import { useWorkspace } from "./Workspace";
import {
  MAX_RECAP_SEGMENTS,
  RECAP_POLL_MS,
  RECAP_STATE_LABEL,
  citationLabel,
  createRecapBody,
  parseRecap,
  parseRecapList,
  parseRecapSources,
  parseReviewPreview,
  parseTaskPreview,
  recapPath,
  recapReason,
  recapSourcesPath,
  recapTaskPath,
  recapTime,
  recapsPath,
  reviewBody,
  reviewProblems,
  startReview,
  type Recap,
  type RecapAction,
  type RecapItem,
  type RecapReview,
  type RecapSources,
  type RecapTaskPreview,
} from "../../shared/communication/meetingRecap";

function Choice({ label, checked, disabled = false, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={{ minHeight: metrics.touch, flexDirection: "row", alignItems: "center", gap: space.sm, opacity: disabled ? 0.5 : 1 }}
    >
      <Text>{checked ? "☑" : "☐"}</Text>
      <Text style={[copyStyle.text, { flex: 1 }]}>{label}</Text>
    </Pressable>
  );
}

export default function MeetingRecap({ call, onClose }: { call: string; onClose: () => void }) {
  const w = useWorkspace();
  const people = w.work?.people ?? [];
  const [sources, setSources] = useState<RecapSources | null>(null);
  const [recaps, setRecaps] = useState<Recap[]>([]);
  const [recap, setRecap] = useState<Recap | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [review, setReview] = useState<RecapReview | null>(null);
  const [preview, setPreview] = useState<{ reviewHash: string; blockedUserIds: string[] } | null>(null);
  const [task, setTask] = useState<{ item: RecapItem; preview: RecapTaskPreview } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const alive = useRef(true);
  // One key per selection: a retry after a lost answer is the same recap.
  const attempt = useRef("");
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? "Company member";
  // A 404 (older server, or no transcript access) is shown here; it does not
  // reset the workspace.
  const ask = (path: string, method = "GET", body?: unknown) =>
    client.requestRecap<unknown>(`/companies/${encodeURIComponent(w.company)}${path}`, method, body);

  function show(next: Recap | null) {
    setRecap(next);
    setReview(next?.draft ? startReview(next) : null);
    setPreview(null);
    setTask(null);
  }
  async function act(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (!alive.current) return;
      setError((e as Error).message);
      // The recap went stale under the reviewer: show that, not the old text.
      if (recap && (e as { code?: unknown }).code === "recap_stale")
        await ask(recapPath(call, recap.id))
          .then((answer) => {
            if (alive.current) show(parseRecap(answer));
          })
          .catch(() => undefined);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function loadList() {
    const [list, available] = await Promise.all([ask(recapsPath(call)), ask(recapSourcesPath(call))]);
    if (!alive.current) return;
    setRecaps(parseRecapList(list));
    setSources(parseRecapSources(available));
  }
  useEffect(() => {
    alive.current = true;
    loadList()
      .catch((e: unknown) => {
        if (alive.current)
          setError((e as { status?: unknown }).status === 404 ? "There is no recap or transcript here for you." : (e as Error).message);
      })
      .finally(() => {
        if (alive.current) setLoaded(true);
      });
    return () => {
      alive.current = false;
    };
    // The sheet is opened for one call of one company.
  }, [w.company, call]);
  const waiting = recap?.state === "generating" && w.foreground ? recap.id : "";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      ask(recapPath(call, waiting))
        .then((answer) => {
          const next = parseRecap(answer);
          if (alive.current && next && next.state !== "generating") show(next);
        })
        .catch((e: Error) => {
          if (alive.current) setError(e.message);
        });
    }, RECAP_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, call]);

  const back = () => {
    show(null);
    setSelecting(false);
    setError("");
    void loadList().catch(() => undefined);
  };
  const choose = (ids: string[]) => {
    setChosen(ids);
    attempt.current = "";
  };
  const open = (id: string) =>
    act(async () => {
      const answer = parseRecap(await ask(recapPath(call, id)));
      if (alive.current) show(answer);
    });
  const more = () =>
    act(async () => {
      const next = parseRecapSources(await ask(recapSourcesPath(call, sources!.transcriptId, sources!.nextOffset)));
      if (alive.current) setSources({ ...next, segments: [...sources!.segments, ...next.segments] });
    });
  const create = () =>
    act(async () => {
      attempt.current ||= Crypto.randomUUID();
      const picked = sources!.segments.filter((s) => chosen.includes(s.segmentId));
      const answer = parseRecap(await ask(recapsPath(call), "POST", createRecapBody(sources!, picked, attempt.current)));
      if (!alive.current) return;
      setSelecting(false);
      choose([]);
      show(answer);
    });
  const change = (next: RecapReview) => {
    setReview(next);
    setPreview(null); // an edit always needs a new preview
  };
  const changeAction = (index: number, edit: Partial<RecapAction>) =>
    change({ ...review!, actions: review!.actions.map((a, i) => (i === index ? { ...a, ...edit } : a)) });
  const check = () =>
    act(async () => {
      const answer = parseReviewPreview(await ask(recapPath(call, recap!.id, "preview"), "POST", reviewBody(recap!, review!)));
      if (alive.current) setPreview(answer);
    });
  const approve = () =>
    act(async () => {
      const answer = parseRecap(await ask(recapPath(call, recap!.id, "approve"), "POST", reviewBody(recap!, review!, preview!.reviewHash)));
      if (alive.current) show(answer);
    });
  const discard = () =>
    act(async () => {
      await ask(recapPath(call, recap!.id, "discard"), "POST");
      if (alive.current) back();
    });
  const checkTask = (item: RecapItem) =>
    act(async () => {
      const answer = parseTaskPreview(await ask(recapTaskPath(call, recap!.id, item.id, true), "POST"));
      if (alive.current) setTask({ item, preview: answer });
    });
  const createTask = () =>
    act(async () => {
      await ask(recapTaskPath(call, recap!.id, task!.item.id), "POST", { reviewHash: task!.preview.reviewHash, confirmAudience: true });
      const answer = parseRecap(await ask(recapPath(call, recap!.id)));
      if (alive.current) show(answer);
    });

  const problems = review ? reviewProblems(review) : [];
  const unavailable = sources && !sources.available ? recapReason(sources.reason, "Recaps are not available on this server.") : "";
  const selectable = sources?.segments.filter((s) => s.selectable) ?? [];
  const eligible = people.filter((p) => recap?.eligibleUserIds.includes(p.id));
  return (
    <Sheet title="Meeting recap" onClose={onClose}>
      <Box style={copyStyle.stack}>
        {!loaded && <Text accessibilityLiveRegion="polite">Loading…</Text>}
        {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}

        {loaded && !recap && !selecting && sources && (
          <>
            {recaps.length === 0 && <Text style={copyStyle.text}>No recap of this call yet.</Text>}
            {recaps.map((r) => (
              <Box key={r.id}>
                <Text style={copyStyle.text}>
                  {RECAP_STATE_LABEL[r.state]} · {r.mine ? "You" : name(r.createdBy)}
                  {r.createdAt ? ` · ${new Date(r.createdAt).toLocaleString()}` : ""}
                </Text>
                <Action title="Open recap" disabled={busy} onPress={() => void open(r.id)} />
              </Box>
            ))}
            {!!unavailable && <Text style={ui.subtitle}>{unavailable}</Text>}
            {!unavailable && !sources.transcripts.some((t) => t.complete) && (
              <Text style={ui.subtitle}>A recap needs a finished transcript. This call has none that you can read.</Text>
            )}
            {!unavailable && sources.canCreate && sources.complete && selectable.length > 0 && (
              <Action primary title="Choose transcript segments" onPress={() => setSelecting(true)} />
            )}
          </>
        )}

        {selecting && sources && (
          <>
            <Text style={ui.subtitle}>{sources.notice}</Text>
            <Text style={ui.title}>Segments: {chosen.length} of at most {MAX_RECAP_SEGMENTS} chosen</Text>
            {sources.segments.map((s) =>
              s.selectable ? (
                <Choice
                  key={s.segmentId}
                  label={`${recapTime(s.startMs)} ${s.speakerName}: ${s.text}`}
                  checked={chosen.includes(s.segmentId)}
                  disabled={!chosen.includes(s.segmentId) && chosen.length >= MAX_RECAP_SEGMENTS}
                  onChange={(on) => choose(on ? [...chosen, s.segmentId] : chosen.filter((id) => id !== s.segmentId))}
                />
              ) : (
                <Text key={s.segmentId} style={ui.subtitle}>{recapTime(s.startMs)} Withheld: consent was withdrawn.</Text>
              ),
            )}
            {sources.nextOffset !== undefined && <Action title="Load more" disabled={busy} onPress={() => void more()} />}
            <Action
              title="Choose all loaded"
              disabled={busy || selectable.length === 0}
              onPress={() => choose(selectable.slice(0, MAX_RECAP_SEGMENTS).map((s) => s.segmentId))}
            />
            <Action primary title="Draft recap" disabled={busy || chosen.length === 0} onPress={() => void create()} />
            <Action quiet title="Back" onPress={() => setSelecting(false)} />
          </>
        )}

        {recap && (
          <>
            <Text style={ui.title} accessibilityLiveRegion="polite">{RECAP_STATE_LABEL[recap.state]}</Text>
            {recap.state === "generating" && <Text style={ui.subtitle}>The local model is working. You can close this and come back.</Text>}
            {(recap.state === "failed" || recap.state === "stale") && <Text style={copyStyle.text}>{recapReason(recap.reason)}</Text>}

            {recap.state === "draft" && review && (
              <>
                <Text style={ui.subtitle}>
                  Generated text can be wrong. Check each point against its meeting time before you approve.
                  {recap.draft!.dropped > 0 ? ` ${recap.draft!.dropped} suggestion(s) without a valid source were left out.` : ""}
                </Text>
                {review.summary.map((line, i) => (
                  <Box key={"line" + i}>
                    <Text style={copyStyle.text}>Summary point {i + 1}{line.uncertain ? " (uncertain)" : ""}</Text>
                    <TextInput
                      accessibilityLabel={`Summary point ${i + 1}`}
                      style={ui.input}
                      multiline
                      maxLength={2000}
                      value={line.text}
                      onChangeText={(value) => change({ ...review, summary: review.summary.map((l, n) => (n === i ? { ...l, text: value } : l)) })}
                    />
                    <Text style={ui.subtitle}>{citationLabel(line.segmentIds, recap.sources)}</Text>
                    <Action
                      quiet
                      title="Remove"
                      accessibilityLabel={`Remove summary point ${i + 1}`}
                      onPress={() => change({ ...review, summary: review.summary.filter((_, n) => n !== i) })}
                    />
                  </Box>
                ))}
                {review.actions.map((action, i) => (
                  <Box key={"action" + i} style={copyStyle.stack}>
                    <Text style={copyStyle.text}>Action item {i + 1}</Text>
                    <TextInput
                      accessibilityLabel={`Title of action item ${i + 1}`}
                      style={ui.input}
                      maxLength={240}
                      value={action.title}
                      onChangeText={(title) => changeAction(i, { title })}
                    />
                    <TextInput
                      accessibilityLabel={`Description of action item ${i + 1}`}
                      style={ui.input}
                      multiline
                      maxLength={4000}
                      value={action.description}
                      onChangeText={(description) => changeAction(i, { description })}
                    />
                    <PersonPicker
                      label={`Owner of action item ${i + 1}`}
                      people={eligible}
                      includeViewers
                      value={action.ownerId}
                      onChange={(ownerId) => changeAction(i, { ownerId })}
                    />
                    <TextInput
                      accessibilityLabel={`Due date of action item ${i + 1}, optional, year-month-day`}
                      placeholder="Due date (optional): YYYY-MM-DD"
                      placeholderTextColor="#6b7588"
                      style={ui.input}
                      maxLength={10}
                      value={action.dueDate}
                      onChangeText={(dueDate) => changeAction(i, { dueDate })}
                    />
                    <Text style={ui.subtitle}>{citationLabel(action.segmentIds, recap.sources)}</Text>
                    <Action
                      quiet
                      title="Remove"
                      accessibilityLabel={`Remove action item ${i + 1}`}
                      onPress={() => change({ ...review, actions: review.actions.filter((_, n) => n !== i) })}
                    />
                  </Box>
                ))}
                <Text style={ui.title}>Share the approved recap with</Text>
                <Text style={ui.subtitle}>Only people who can read this transcript are listed.</Text>
                {eligible.filter((p) => p.id !== recap.createdBy).map((p) => (
                  <Choice
                    key={p.id}
                    label={p.name}
                    checked={review.recipientIds.includes(p.id)}
                    onChange={(on) => change({ ...review, recipientIds: on ? [...review.recipientIds, p.id] : review.recipientIds.filter((id) => id !== p.id) })}
                  />
                ))}
                {problems.map((p) => <Text key={p} style={ui.subtitle}>{p}</Text>)}
                {!!preview?.blockedUserIds.length && (
                  <Text style={ui.error} accessibilityRole="alert">
                    These people cannot read the transcript, so they cannot receive the recap or own an item: {preview.blockedUserIds.map(name).join(", ")}.
                  </Text>
                )}
                {preview?.reviewHash ? (
                  <>
                    <Text style={copyStyle.text}>
                      {review.recipientIds.length ? `Shared with: ${review.recipientIds.map(name).join(", ")}.` : "Shared with nobody else."} No task is created yet.
                    </Text>
                    <Action primary title="Approve recap" disabled={busy} onPress={() => void approve()} />
                  </>
                ) : (
                  <Action primary title="Check recap" disabled={busy || problems.length > 0} onPress={() => void check()} />
                )}
                <Action title="Discard draft" disabled={busy} onPress={() => void discard()} />
              </>
            )}

            {recap.state === "approved" && (
              <>
                {recap.summary.map((line, i) => (
                  <Box key={"line" + i}>
                    <Text style={copyStyle.text}>{line.text}</Text>
                    <Text style={ui.subtitle}>{citationLabel(line.segmentIds, recap.sources)}</Text>
                  </Box>
                ))}
                {recap.items.map((item) => (
                  <Box key={item.id} style={copyStyle.stack}>
                    <Text style={ui.title}>{item.title}</Text>
                    {!!item.description && <Text style={copyStyle.text}>{item.description}</Text>}
                    <Text style={ui.subtitle}>Owner: {name(item.ownerId)} · {citationLabel(item.segmentIds, recap.sources)}</Text>
                    {item.task.state === "available" && <Text style={copyStyle.text}>Task: {item.task.title} · {item.task.status}</Text>}
                    {item.task.state === "unavailable" && <Text style={copyStyle.text}>A task exists that you cannot open.</Text>}
                    {item.task.state === "none" && recap.canCreateTasks && task?.item.id !== item.id && (
                      <Action title="Create task" accessibilityLabel={`Create task: ${item.title}`} disabled={busy} onPress={() => void checkTask(item)} />
                    )}
                    {task?.item.id === item.id && (
                      <>
                        <Text style={copyStyle.text}>
                          {task.preview.outcome === "existing"
                            ? "This action is already a task. Confirming links it here."
                            : `Can open the task: ${task.preview.audienceUserIds.map(name).join(", ")}.`}
                        </Text>
                        {task.preview.roleReaderIds.length > 0 && (
                          <Text style={copyStyle.text}>
                            By role, without access to the transcript: {task.preview.roleReaderIds.map(name).join(", ")}.
                          </Text>
                        )}
                        <Action primary title="Confirm task" disabled={busy} onPress={() => void createTask()} />
                        <Action quiet title="Cancel" onPress={() => setTask(null)} />
                      </>
                    )}
                  </Box>
                ))}
                {recap.mine && !recap.canCreateTasks && recap.items.some((i) => i.task.state === "none") && (
                  <Text style={ui.subtitle}>This recap can no longer create tasks. Make a new recap to continue.</Text>
                )}
                {recap.mine && <Action title="Withdraw recap" disabled={busy} onPress={() => void discard()} />}
              </>
            )}
            <Action quiet title="Back" onPress={back} />
          </>
        )}
      </Box>
    </Sheet>
  );
}
