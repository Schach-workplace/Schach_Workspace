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
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
import { metrics, space } from "./mobileTheme";
import { useWorkspace } from "./Workspace";
import {
  RECAP_POLL_MS,
  RECAP_STATE_LABEL,
  chooseThatFit,
  citedSegments,
  createRecapBody,
  differenceLabel,
  parseRecap,
  parseRecapList,
  parseRecapSources,
  parseReviewPreview,
  parseTaskPreview,
  recapPath,
  recapReason,
  recapSourcesPath,
  recapTaskPath,
  recapsPath,
  reviewBody,
  reviewProblems,
  segmentLine,
  selectionFits,
  selectionLabel,
  selectionSize,
  startReview,
  unselectableLabel,
  type Recap,
  type RecapAction,
  type RecapItem,
  type RecapReview,
  type RecapSegment,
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

/** The words behind an entry. A wrong claim can cite a real segment, so the
 * person reviewing compares the two here. */
function Cited({ ids, sources, label }: { ids: readonly string[]; sources: readonly RecapSegment[]; label: string }) {
  const cited = citedSegments(ids, sources);
  return (
    <Box accessibilityLabel={`Transcript behind ${label}`} style={ui.quote}>
      {cited.length === 0 && <Text style={ui.subtitle}>No source.</Text>}
      {cited.map((s) => <Text key={s.segmentId} style={ui.subtitle}>{segmentLine(s)}</Text>)}
    </Box>
  );
}

const SEARCH_PEOPLE_FROM = 9;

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
  const [find, setFind] = useState("");
  const alive = useRef(true);
  // One key per selection: a retry after a lost answer is the same recap.
  const attempt = useRef("");
  const shown = useRef("");
  const selectionSent = useUnsavedForm(chosen.length > 0);
  const reviewSent = useUnsavedForm(!!recap && !!review && JSON.stringify(review) !== JSON.stringify(startReview(recap)));
  const name= (id: string) => people.find((p) => p.id === id)?.name ?? "Company member";
  // A 404 (older server, or no transcript access) is shown here; it does not
  // reset the workspace.
  const ask = (path: string, method = "GET", body?: unknown) =>
    client.requestRecap<unknown>(`/companies/${encodeURIComponent(w.company)}${path}`, method, body);

  function show(next: Recap | null) {
    shown.current = next?.id ?? "";
    setRecap(next);
    setReview(next?.draft ? startReview(next) : null);
    setFind("");
    setPreview(null);
    setTask(null);
  }
  function choose(ids: string[]) {
    setChosen(ids);
    attempt.current = "";
  }
  /** The call itself is refused: nothing of its transcript or recaps may stay. */
  function dropAll() {
    show(null);
    setRecaps([]);
    setSources(null);
    setSelecting(false);
    choose([]);
    setError(notAvailableText);
  }
  /** Reads one recap. A refused one leaves the sheet, unless another one is open by now. */
  async function readRecap(id: string) {
    try {
      return parseRecap(await ask(recapPath(call, id)));
    } catch (e) {
      if (!isRefused(e)) throw e;
      if (alive.current) {
        setRecaps((list) => list.filter((r) => r.id !== id));
        if (shown.current === id) {
          show(null);
          setError(notAvailableText);
        }
      }
      throw new Error(notAvailableText);
    }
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
        await readRecap(recap.id)
          .then((answer) => {
            if (alive.current) show(answer);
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
        if (!alive.current) return;
        if (isRefused(e)) dropAll();
        else setError((e as Error).message);
        // Nothing was shown yet, so nothing is gone
        if ((e as { status?: unknown }).status === 404) setError("There is no recap or transcript here for you.");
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
      readRecap(waiting)
        .then((next) => {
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
    void loadList().catch((e: unknown) => {
      if (alive.current && isRefused(e)) dropAll();
    });
  };
  const open = (id: string) =>
    act(async () => {
      const answer = await readRecap(id);
      if (alive.current) show(answer);
    });
  const more = () =>
    act(async () => {
      const answer = await ask(recapSourcesPath(call, sources!.transcriptId, sources!.nextOffset)).catch((e: unknown) => {
        if (!isRefused(e)) throw e;
        if (alive.current) dropAll();
        throw new Error(notAvailableText);
      });
      const next = parseRecapSources(answer);
      if (alive.current) setSources({ ...next, segments: [...sources!.segments, ...next.segments] });
    });
  const create = () =>
    act(async () => {
      attempt.current ||= Crypto.randomUUID();
      const answer = parseRecap(await ask(recapsPath(call), "POST", createRecapBody(sources!, picked, attempt.current)));
      if (!alive.current) return;
      selectionSent();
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
      if (!alive.current) return;
      reviewSent();
      show(answer);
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
      const answer = await readRecap(recap!.id);
      if (alive.current) show(answer);
    });

  const problems = review ? reviewProblems(review) : [];
  const unavailable = sources && !sources.available ? recapReason(sources.reason, "Recaps are not available on this server.") : "";
  const selectable = sources?.segments.filter((s) => s.selectable) ?? [];
  const picked = selectable.filter((s) => chosen.includes(s.segmentId));
  const size = selectionSize(picked);
  const fits = !!sources && selectionFits(size, sources.limits);
  const eligible = people.filter((p) => recap?.eligibleUserIds.includes(p.id));
  const others = eligible.filter((p) => p.id !== recap?.createdBy);
  const found = others.filter((p) => p.name.toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()));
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
            <Text style={ui.title}>Transcript segments</Text>
            {sources.segments.map((s) =>
              s.selectable ? (
                <Choice
                  key={s.segmentId}
                  label={segmentLine(s)}
                  checked={chosen.includes(s.segmentId)}
                  onChange={(on) => choose(on ? [...chosen, s.segmentId] : chosen.filter((id) => id !== s.segmentId))}
                />
              ) : (
                <Text key={s.segmentId} style={ui.subtitle}>{unselectableLabel(s)}</Text>
              ),
            )}
            {sources.nextOffset !== undefined && <Action title="Load more" disabled={busy} onPress={() => void more()} />}
            <Text style={fits || size.segments === 0 ? copyStyle.text : ui.error} accessibilityLiveRegion="polite">{selectionLabel(size, sources.limits)}</Text>
            <Action
              title="Choose all that fit"
              disabled={busy || selectable.length === 0}
              onPress={() => choose(chooseThatFit(selectable, sources.limits).map((s) => s.segmentId))}
            />
            <Action primary title="Draft recap" disabled={busy || !fits} onPress={() => void create()} />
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
                  Generated text can be wrong, also when it names a source. Compare each point with the words under it before you approve.
                  {recap.draft!.dropped > 0 ? ` ${recap.draft!.dropped} suggestion(s) without a valid source, or beyond what a recap holds, were left out.` : ""}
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
                    <Cited ids={line.segmentIds} sources={recap.sources} label={`summary point ${i + 1}`} />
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
                      style={ui.input}
                      maxLength={10}
                      value={action.dueDate}
                      onChangeText={(dueDate) => changeAction(i, { dueDate })}
                    />
                    <Cited ids={action.segmentIds} sources={recap.sources} label={`action item ${i + 1}`} />
                    <Action
                      quiet
                      title="Remove"
                      accessibilityLabel={`Remove action item ${i + 1}`}
                      onPress={() => change({ ...review, actions: review.actions.filter((_, n) => n !== i) })}
                    />
                  </Box>
                ))}
                <Text style={ui.title}>Share the approved recap with</Text>
                <Text style={ui.subtitle}>
                  Only people of this meeting&apos;s transcript are listed. Company admins can also open approved recaps; each time is recorded.
                </Text>
                {others.length >= SEARCH_PEOPLE_FROM && (
                  <TextInput accessibilityLabel="Find a person" placeholder="Find a person" style={ui.input} value={find} onChangeText={setFind} />
                )}
                {others.length > 0 && found.length === 0 && <Text style={ui.subtitle}>No matching person.</Text>}
                {found.map((p) => (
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
                    These people did not take part in this transcript, so they cannot receive the recap or own an item: {preview.blockedUserIds.map(name).join(", ")}.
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
                    <Cited ids={line.segmentIds} sources={recap.sources} label={`summary point ${i + 1}`} />
                  </Box>
                ))}
                {recap.items.map((item) => (
                  <Box key={item.id} style={copyStyle.stack}>
                    <Text style={ui.title}>{item.title}</Text>
                    {!!item.description && <Text style={copyStyle.text}>{item.description}</Text>}
                    <Text style={ui.subtitle}>Owner: {name(item.ownerId)}</Text>
                    <Cited ids={item.segmentIds} sources={recap.sources} label={item.title} />
                    {item.task.state === "available" && <Text style={copyStyle.text}>Task: {item.task.title} · {item.task.status}</Text>}
                    {item.task.state === "unavailable" && <Text style={copyStyle.text}>A task exists that you cannot open.</Text>}
                    {item.task.state === "none" && recap.canCreateTasks && task?.item.id !== item.id && (
                      <Action title="Create task" accessibilityLabel={`Create task: ${item.title}`} disabled={busy} onPress={() => void checkTask(item)} />
                    )}
                    {task?.item.id === item.id && (
                      <>
                        {task.preview.outcome === "existing" && (
                          <>
                            <Text style={copyStyle.text}>
                              This action is already a task
                              {task.preview.existingTask ? `: ${task.preview.existingTask.title} · ${task.preview.existingTask.status}` : ""}. You can link it here. Linking does not change it.
                            </Text>
                            {task.preview.differences.map((d) => <Text key={d.field} style={ui.subtitle}>{differenceLabel(d, name)}</Text>)}
                          </>
                        )}
                        <Text style={copyStyle.text}>Can open the task: {task.preview.audienceUserIds.map(name).join(", ")}.</Text>
                        {task.preview.roleReaderIds.length > 0 && (
                          <Text style={copyStyle.text}>
                            By role, although they did not take part in the transcript: {task.preview.roleReaderIds.map(name).join(", ")}.
                          </Text>
                        )}
                        <Action primary title={task.preview.outcome === "existing" ? "Link this task" : "Confirm task"} disabled={busy} onPress={() => void createTask()} />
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
