import { useEffect, useEffectEvent, useState } from "react";
import { FlatList } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
import { Page, useWorkspace } from "./Workspace";
import { Action, Sheet, ui } from "./ConnectUI";
import {
  ScreenHeading,
  Surface,
  RecordCard,
  EmptyState,
  SectionHeading,
  StatusNotice,
  mobileUI,
} from "./MobileUI";
import { useExecutionRead, useExecutionMutation } from "./execution";
import { useRamInput } from "./ramInput";
import PersonPicker from "./PersonPicker";
import { ReportField } from "./ReportControls";
import ReviewedFileExport from "./ReviewedFileExport";
import {
  knowledgeDraft,
  knowledgeSubmission,
  knowledgeMarkdown,
} from "../../shared/knowledge/drafts";
import type {
  KnowledgeArticle,
  KnowledgeFields,
  KnowledgeDetail,
  KnowledgeList,
  KnowledgeAnswer,
  KnowledgeAnswerInput,
  KnowledgeMutationResult,
} from "../../shared/knowledge/types";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
import { formatWorkDate } from "./workDates";
import { notAvailableText } from "./features/shell/accessRule";
import { useUnsavedForm } from "./features/shell/unsavedForm";
const pilots = ["engineering", "office", "field", "all"] as const;
const guidanceStates = { draft: "Draft", published: "Published", archived: "Archived" };
export default function KnowledgeScreen() {
  const w = useWorkspace();
  return (
    <Home
      key={[
        w.company,
        w.session?.user.id,
        w.policyEpoch,
        w.work?.readBasis,
      ].join(":")}
    />
  );
}
function Home() {
  const w = useWorkspace(),
    [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [selected, setSelected] = useState(""),
    [creating, setCreating] = useState(false),
    [citedOpen, setCitedOpen] = useState(false),
    [sources, setSources] = useState<string[]>([]),
    [question, setQuestion] = useState(""),
    [answer, setAnswer] = useState<KnowledgeAnswerInput>();
  const q = useExecutionRead<KnowledgeList>(
    "/knowledge?" + new URLSearchParams({ query }),
  );
  const reload = useEffectEvent(() => q.retry());
  useEffect(() => {
    const timer = setInterval(() => reload(), 15000);
    return () => clearInterval(timer);
  }, []);
  const rows = q.ready ? (q.data?.articles ?? []) : [];
  function applySearch() {
    setQuery(search.trim());
    setAnswer(undefined);
    setSources([]);
  }
  return (
    <Page scroll={false} safeBottom>
      {!!selected && (
        <Sheet
          title="Guidance"
          scroll={false}
          swipeToDismiss
          onClose={() => {
            setSelected("");
            q.retry();
          }}
        >
          <Detail id={selected} />
        </Sheet>
      )}
      <Box style={{ flex: 1 }}>
        <FlatList
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          data={rows}
          keyExtractor={(a) => a.id}
          ListHeaderComponent={
            <Box style={copyStyle.stack}>
              <ScreenHeading
                title="Knowledge"
                description="Reviewed guidance for engineering, office and field work."
                action={
                  !!w.work && w.work.me.role !== "viewer" ? (
                    <Action
                      title="New guidance"
                      primary
                      onPress={() => setCreating(true)}
                    />
                  ) : undefined
                }
              />
              <Box>
                <Text style={mobileUI.filterLabel}>Search guidance</Text>
                <TextInput
                  placeholderTextColor={colors.secondary}
                  accessibilityLabel="Search guidance"
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Title or keyword"
                  autoCorrect={false}
                  returnKeyType="search"
                  onSubmitEditing={applySearch}
                  style={ui.input}
                />
                <Box style={ui.row}>
                  <Action title="Search guidance" onPress={applySearch} />
                  {!!(query || search) && (
                    <Action
                      title="Clear search"
                      quiet
                      onPress={() => {
                        setSearch("");
                        setQuery("");
                        setAnswer(undefined);
                        setSources([]);
                      }}
                    />
                  )}
                </Box>
              </Box>
              <Action
                title={citedOpen ? "Hide cited answers" : "Find a cited answer"}
                expanded={citedOpen}
                onPress={() => setCitedOpen((open) => !open)}
              />
              {citedOpen && (
                <Surface>
                  <SectionHeading
                    title="Cited answers"
                    description="Choose up to eight published sources below. Answers quote matching passages and cite their sources."
                  />
                  <Text style={ui.metadata}>
                    {sources.length} of 8 sources selected
                  </Text>
                  <Text style={mobileUI.filterLabel}>Guidance question</Text>
                  <TextInput
                    placeholderTextColor={colors.secondary}
                    accessibilityLabel="Guidance question"
                    maxLength={1000}
                    value={question}
                    onChangeText={(s) => {
                      setQuestion(s);
                      setAnswer(undefined);
                    }}
                    style={ui.input}
                  />
                  <Action
                    title="Find cited guidance"
                    primary
                    disabled={!q.ready || !sources.length || !question.trim()}
                    onPress={() =>
                      setAnswer({ articleIds: [...sources], question })
                    }
                  />
                </Surface>
              )}
              {citedOpen && answer && q.ready && (
                <Answer key={JSON.stringify(answer)} input={answer}
                  currentVersions={new Map(rows.filter((article) => article.state === "published")
                    .map(({ id, version }) => [id, version]))}
                  onRefresh={q.retry}
                  onOpen={(id) => {
                    setAnswer(undefined);
                    setSelected(id);
                  }} />
              )}
              {!!q.error && (
                <StatusNotice
                  tone="error"
                  action={
                    <Action title="Retry guidance" onPress={() => q.retry()} />
                  }
                >
                  {q.denied ? notAvailableText : q.error}
                </StatusNotice>
              )}
            </Box>
          }
          ListEmptyComponent={
            q.error ? undefined : q.ready ? (
              <EmptyState
                title={
                  query
                    ? "No guidance matches your search"
                    : "No guidance to show"
                }
                description={
                  query
                    ? "Try a different word or clear the search."
                    : "Guidance appears here when it is available to you."
                }
              />
            ) : (
              <StatusNotice>Checking current guidance…</StatusNotice>
            )
          }
          renderItem={({ item: a }) => (
            <Box>
              <RecordCard
                title={a.title}
                label={"Open guidance: " + a.title}
                status={guidanceStates[a.state]}
                statusTone={a.state === "published" ? "success" : "neutral"}
                detail={
                  a.pilot +
                  " · v" +
                  a.version +
                  (a.reviewDueDate ? ` · Review due ${formatWorkDate(a.reviewDueDate)}` : "")
                }
                onPress={() => {
                  setAnswer(undefined);
                  setSelected(a.id);
                }}
              />
              {citedOpen && a.state === "published" && (
                <Action
                  title={
                    (sources.includes(a.id)
                      ? "✓ Selected source: "
                      : "Select source: ") + a.title
                  }
                  selected={sources.includes(a.id)}
                  disabled={!sources.includes(a.id) && sources.length >= 8}
                  onPress={() => {
                    setAnswer(undefined);
                    setSources((s) =>
                      s.includes(a.id)
                        ? s.filter((id) => id !== a.id)
                        : [...s, a.id],
                    );
                  }}
                />
              )}
            </Box>
          )}
        />
      </Box>
      {creating && (
        <Editor
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            setSelected(id);
            q.retry();
          }}
        />
      )}
    </Page>
  );
}
function Answer({ input, currentVersions, onRefresh, onOpen }: {
  input: KnowledgeAnswerInput;
  currentVersions: Map<string, number>;
  onRefresh: () => void;
  onOpen: (id: string) => void;
}) {
  const q = useExecutionRead<KnowledgeAnswer>(
    "/knowledge/answers",
    true,
    input,
  );
  const stale = !!q.data?.citations?.some(({ id, version }) => currentVersions.get(id) !== version);
  return (
    <Surface>
      <Text style={mobileUI.sectionTitle}>Selected-source passages</Text>
      {!q.ready ? (
        <Text style={copyStyle.text}>
          {q.denied
            ? notAvailableText
            : q.error || "Checking current selected sources…"}
        </Text>
      ) : stale ? (
        <StatusNotice tone="neutral" action={<Action title="Refresh cited guidance" onPress={() => {
          onRefresh();
          q.retry();
        }} />}>
          A cited article changed or is no longer visible. Refresh to get an answer from the current approved sources.
        </StatusNotice>
      ) : (
        <>
          <Text style={ui.body}>
            {q.data?.abstained ? q.data.reason : q.data?.answer}
          </Text>
          {q.data?.citations.map((c, i) => (
            <Box key={c.id} style={copyStyle.stack}>
              <Text style={mobileUI.recordTitle}>[{i + 1}] {c.title} · version {c.version}</Text>
              {!!c.excerpt && <Text style={copyStyle.text}>{c.excerpt}</Text>}
              <Action title="Open cited guidance" accessibilityLabel={`Open cited guidance: ${c.title}`}
                onPress={() => onOpen(c.id)} />
            </Box>
          ))}
        </>
      )}
    </Surface>
  );
}
function Detail({ id }: { id: string }) {
  const q = useExecutionRead<KnowledgeDetail>("/knowledge/" + id),
    [edit, setEdit] = useState(false),
    [review, setReview] = useState(false),
    [exporting, setExporting] = useState(false);
  if (q.denied && (edit || review || exporting)) {
    setEdit(false);
    setReview(false);
    setExporting(false);
  }
  const reload = useEffectEvent(() => q.retry());
  useEffect(() => {
    const timer = setInterval(() => reload(), 15000);
    return () => clearInterval(timer);
  }, []);
  const d = q.ready ? q.data : undefined;
  return (
    <Box style={{ flex: 1 }}>
      {!d ? (
        <Text style={copyStyle.text}>
          {q.denied
            ? notAvailableText
            : q.error || "Checking current guidance access…"}
        </Text>
      ) : (
        <FlatList
          showsVerticalScrollIndicator={false}
          data={d.reviews}
          keyExtractor={(r) => r.id}
          ListHeaderComponent={
            <Box style={copyStyle.stack}>
              <ScreenHeading
                title={d.article.title}
                description={
                  d.article.pilot +
                  " · " +
                  d.article.state +
                  " · version " +
                  d.article.version
                }
              />
              <Surface>
                <Text style={ui.body}>{d.article.body}</Text>
                <Text style={ui.subtitle}>
                  Review due {d.article.reviewDueDate} in company time.
                  Audience:{" "}
                  {d.article.audience === "company"
                    ? "active company members"
                    : "selected readers, owner and reviewer"}
                  .
                </Text>
              </Surface>
              <Action
                title="Export guidance document"
                onPress={() => setExporting(true)}
              />
              {d.canEdit && (
                <Action
                  title="Edit guidance draft"
                  onPress={() => setEdit(true)}
                />
              )}
              {d.canReview && (
                <Action
                  title="Review guidance publication"
                  onPress={() => setReview(true)}
                />
              )}
              <Text style={mobileUI.sectionTitle}>Review history</Text>
            </Box>
          }
          ListEmptyComponent={
            <Text style={ui.subtitle}>No visible review entries.</Text>
          }
          renderItem={({ item: r }) => (
            <Surface>
              <Text style={ui.name}>
                {r.decision} · version {r.articleVersion}
              </Text>
              <Text style={ui.body}>{r.reason}</Text>
            </Surface>
          )}
        />
      )}
      {exporting && d && (
        <ReviewedFileExport<KnowledgeDetail>
          title="Guidance document export"
          path={"/knowledge/" + id}
          fileName="workspace-guidance.md"
          description="Export this guidance title, body, version, publication state and review date."
          signature={(v) => v.article.id + ":" + v.article.version}
          summarize={(v) => [
            v.article.title,
            "Version " + v.article.version + " · " + v.article.state,
            "Publication audience: " + v.article.audience,
          ]}
          serialize={(v) => knowledgeMarkdown(v.article)}
          options={{
            mimeType: "text/markdown",
            UTI: "public.plain-text",
            dialogTitle: "Share reviewed guidance",
          }}
          onClose={() => setExporting(false)}
        />
      )}
      {edit && d?.canEdit && (
        <Editor
          article={d.article}
          onClose={() => setEdit(false)}
          onSaved={() => {
            setEdit(false);
            q.retry();
          }}
        />
      )}
      {review && d?.canReview && (
        <Review
          article={d.article}
          onClose={() => setReview(false)}
          onSaved={() => {
            setReview(false);
            q.retry();
          }}
        />
      )}
    </Box>
  );
}
function Field({
  label,
  value,
  onChange,
  disabled,
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  disabled: boolean;
  multiline?: boolean;
}) {
  return (
    <Box style={copyStyle.stack}>
      <Text style={ui.name}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.secondary}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        multiline={multiline}
        style={ui.input}
      />
    </Box>
  );
}
function Editor({
  article: initialArticle,
  onClose,
  onSaved,
}: {
  article?: KnowledgeArticle;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const w = useWorkspace(),
    form = "$knowledge:" + (initialArticle?.id ?? "new") + ":edit",
    [authored, setAuthored, retireAuthored] = useRamInput<{
      source: KnowledgeArticle | undefined;
      fields: KnowledgeFields;
    }>(form, "boundDraft", () => ({
      source: initialArticle,
      fields: knowledgeDraft(initialArticle),
    }));
  const { source: article, fields: draft } = authored;
  const setDraft = (update: (fields: KnowledgeFields) => KnowledgeFields) =>
    setAuthored((d) => ({ ...d, fields: update(d.fields) }));
  const sent = useUnsavedForm(
    JSON.stringify(draft) !== JSON.stringify(knowledgeDraft(article)),
  );

  const action = useExecutionMutation(
      form,
      article ? ["/knowledge/" + article.id] : [],
    ),
    shown = knowledgeSubmission(draft, action.attempt),
    locked = action.busy || !!action.attempt,
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState("");
  const set = (k: keyof KnowledgeFields, v: unknown) => {
    setConfirmed(false);
    setDraft((d) => ({ ...d, [k]: v }));
  };
  async function save() {
    if (!confirmed && !action.attempt) return;
    try {
      setAuthored(authored);
      const r = await action.execute<KnowledgeMutationResult>(
        "/knowledge" + (article ? "/" + article.id : ""),
        action.attempt?.payload ?? {
          ...draft,
          ...(article ? { expectedVersion: article.version } : {}),
        },
        article ? "PATCH" : "POST",
        () => {
          retireAuthored(authored);
          sent();
        },
      );
      retireAuthored(authored);
      onSaved(r.id);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const people = w.work?.people ?? [];
  return (
    <Sheet
      title={article ? "Edit guidance draft" : "New guidance"}
      onClose={onClose}
      busy={action.busy}
    >
      <Field
        label="Guidance title"
        value={shown.title}
        onChange={(s) => set("title", s)}
        disabled={locked}
      />
      <Field
        label="Guidance body"
        value={shown.body}
        onChange={(s) => set("body", s)}
        disabled={locked}
        multiline
      />
      <Text style={ui.name}>Pilot audience</Text>
      <Box style={ui.row}>
        {pilots.map((p) => (
          <Action
            key={p}
            title={p}
            selected={shown.pilot === p}
            disabled={locked}
            onPress={() => set("pilot", p)}
          />
        ))}
      </Box>
      <PersonPicker
        label="Independent guidance reviewer"
        people={people}
        excludeIds={[w.session?.user.id ?? ""]}
        value={shown.reviewerId}
        onChange={(s) => set("reviewerId", s)}
        disabled={locked}
      />
      <ReportField
        label="Guidance review due"
        value={shown.reviewDueDate}
        onChange={(s) => set("reviewDueDate", s)}
        calendar="date"
        timezone={w.work?.company.timezone ?? "UTC"}
        disabled={locked}
      />
      <Action
        title="Company publication audience"
        selected={shown.audience === "company"}
        disabled={locked}
        onPress={() => {
          set("audience", "company");
          set("readerIds", []);
        }}
      />
      <Action
        title="Selected publication audience"
        selected={shown.audience === "selected"}
        disabled={locked}
        onPress={() => set("audience", "selected")}
      />
      {shown.audience === "selected" && (
        <Box style={copyStyle.stack}>
          <PersonPicker
            includeViewers
            label="Add guidance reader"
            people={people}
            value=""
            excludeIds={[
              w.session?.user.id ?? "",
              shown.reviewerId,
              ...shown.readerIds,
            ]}
            onChange={(id) => {
              if (id && shown.readerIds.length < 100)
                set("readerIds", [...shown.readerIds, id]);
            }}
            disabled={locked || shown.readerIds.length >= 100}
          />
          {shown.readerIds.map((id) => (
            <Action
              key={id}
              title={
                "Remove reader: " +
                (people.find((p) => p.id === id)?.name ?? id)
              }
              disabled={locked}
              onPress={() =>
                set(
                  "readerIds",
                  shown.readerIds.filter((v) => v !== id),
                )
              }
            />
          ))}
        </Box>
      )}
      {article && (
        <Action
          title={
            shown.state === "archived" ? "Restore draft" : "Archive guidance"
          }
          disabled={locked}
          onPress={() =>
            set("state", shown.state === "archived" ? "draft" : "archived")
          }
        />
      )}
      <Surface>
        <Text style={ui.name}>
          Publication audience:{" "}
          {shown.audience === "company"
            ? "All active members of " +
              (w.session?.companies?.find((c) => c.id === w.company)?.name ??
                w.company)
            : shown.readerIds
                .map((id) => people.find((p) => p.id === id)?.name ?? id)
                .join(", ") || "Owner and reviewer only"}
        </Text>
        <Text style={ui.body}>
          Drafts are visible only to you and the assigned reviewer. The reviewer
          publishes this text to the selected audience. Do not copy private
          conversation content without its explicit publication workflow.
        </Text>
      </Surface>
      {!action.attempt && (
        <Action
          title={
            confirmed
              ? "✓ Guidance audience reviewed"
              : "I reviewed this guidance and publication audience"
          }
          selected={confirmed}
          disabled={action.busy}
          onPress={() => setConfirmed((v) => !v)}
        />
      )}
      {!!(error || action.error) && (
        <StatusNotice tone="error">{error || action.error}</StatusNotice>
      )}
      <Action
        title={
          action.attempt
            ? "Retry original guidance submission"
            : "Save guidance draft"
        }
        primary
        disabled={
          action.busy ||
          (!action.attempt &&
            (!confirmed ||
              !shown.title.trim() ||
              !shown.body.trim() ||
              !shown.reviewerId ||
              !/^\d{4}-\d{2}-\d{2}$/.test(shown.reviewDueDate)))
        }
        onPress={() => void save()}
      />
      {!!action.attempt && (
        <Action
          title="Discard guidance attempt and review latest"
          disabled={action.busy}
          onPress={() => {
            action.abandon();
            retireAuthored(authored);
            setConfirmed(false);
          }}
        />
      )}
    </Sheet>
  );
}
function Review({
  article: initialArticle,
  onClose,
  onSaved,
}: {
  article: KnowledgeArticle;
  onClose: () => void;
  onSaved: () => void;
}) {
  const form = "$knowledge:" + initialArticle.id + ":review";
  const action = useExecutionMutation(form, [
    "/knowledge/" + initialArticle.id,
  ]);
  const [authored, setAuthored, retireAuthored] = useRamInput(
    form,
    "boundDraft",
    () => ({
      source: initialArticle,
      fields: { decision: "return", reason: "" },
    }),
  );
  const { source: article, fields: draft } = authored;
  const setDraft = (update: (fields: typeof draft) => typeof draft) =>
    setAuthored((d) => ({ ...d, fields: update(d.fields) }));
  const shown = (action.attempt?.payload as typeof draft | undefined) ?? draft,
    locked = action.busy || !!action.attempt;
  const [confirmed, setConfirmed] = useState(false);
  const sent = useUnsavedForm(!!draft.reason || draft.decision !== "return");
  async function save() {
    if (!confirmed && !action.attempt) return;
    try {
      setAuthored(authored);
      await action.execute(
        "/knowledge/" + article.id + "/review",
        action.attempt?.payload ?? {
          ...draft,
          expectedVersion: article.version,
        },
        "POST",
        () => {
          retireAuthored(authored);
          sent();
        },
      );
      retireAuthored(authored);
      onSaved();
    } catch {}
  }
  return (
    <Sheet
      title="Review guidance publication"
      onClose={onClose}
      busy={action.busy}
    >
      <Text style={ui.body}>
        {article.title} · reviewed version{" "}
        {(action.attempt?.payload.expectedVersion as number) ?? article.version}
      </Text>
      <Text style={ui.subtitle}>
        Publishing shares exactly this guidance with{" "}
        {article.audience === "company"
          ? "all active company members"
          : article.readerIds.length +
            " selected readers: " +
            article.readerIds.join(", ")}
        , its owner and reviewer.
      </Text>
      <Text style={ui.body}>{article.body}</Text>
      <Action
        title="Return for revision"
        selected={shown.decision === "return"}
        disabled={locked}
        onPress={() => {
          setConfirmed(false);
          setDraft((d) => ({ ...d, decision: "return" }));
        }}
      />
      <Action
        title="Publish reviewed guidance"
        selected={shown.decision === "publish"}
        disabled={locked}
        onPress={() => {
          setConfirmed(false);
          setDraft((d) => ({ ...d, decision: "publish" }));
        }}
      />
      <Field
        label="Guidance review reason"
        value={shown.reason}
        disabled={locked}
        onChange={(reason) => {
          setConfirmed(false);
          setDraft((d) => ({ ...d, reason }));
        }}
        multiline
      />
      {!action.attempt && (
        <Action
          title={
            confirmed
              ? "✓ Review decision confirmed"
              : "I reviewed this decision and publication audience"
          }
          selected={confirmed}
          onPress={() => setConfirmed((v) => !v)}
        />
      )}
      {!!action.error && (
        <StatusNotice tone="error">{action.error}</StatusNotice>
      )}
      <Action
        title={
          action.attempt
            ? "Retry original publication decision"
            : "Record guidance review"
        }
        primary
        disabled={
          action.busy || (!confirmed && !action.attempt) || !shown.reason.trim()
        }
        onPress={() => void save()}
      />
      {!!action.attempt && (
        <Action
          title="Discard publication attempt and review latest"
          disabled={action.busy}
          onPress={() => {
            action.abandon();
            retireAuthored(authored);
            setConfirmed(false);
          }}
        />
      )}
    </Sheet>
  );
}
