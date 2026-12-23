import { useEffect, useRef, useState, useLayoutEffect } from "react";
import { FlatList } from "react-native";
import { Text, Box } from "./GluestackUI";
import { router } from "expo-router";
import { client, NativeApiError } from "./client";
import {
  captureOwner,
  authorizeCapture,
  chooseFinanceFile,
  financeFileIntent,
  authorizeFinanceFile,
  type CaptureScope,
  type PreviewFile,
} from "./capture";
import { Page, useWorkspace } from "./Workspace";
import { Action, ui } from "./ConnectUI";
import {
  EmptyState,
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
  mobileUI,
} from "./MobileUI";
import { useRamInput } from "./ramInput";
import { useExecutionRead, useExecutionMutation } from "./execution";
import type {
  FinanceIntake,
  ReceiptJob,
} from "../../shared/finance/assistanceIntent";
import FinanceIntakeReview, { financePreviewHash } from "./FinanceIntakeReview";
import FinanceReceiptReview from "./FinanceReceiptReview";
import FinanceStatementReview from "./FinanceStatementReview";
import FinanceDuplicateReview from "./FinanceDuplicateReview";
import FinanceReconciliation from "./FinanceReconciliation";
import { copy as copyStyle } from "./copy";
import { notAvailableText } from "./features/shell/accessRule";
export default function FinanceAssistanceScreen({
  initialJob = "",
  initialIntake = "",
  initialTool = "",
  initialCandidate = "",
  initialRow = "",
  initialImport = "",
}: {
  initialJob?: string;
  initialIntake?: string;
  initialTool?: string;
  initialCandidate?: string;
  initialRow?: string;
  initialImport?: string;
}) {
  const w = useWorkspace();
  const [intake, setIntake] = useRamInput(
    "$finance-assistance",
    "intake",
    initialIntake,
  );
  const [job, setJob] = useRamInput("$finance-assistance", "job", initialJob);
  const [department, setDepartment] = useRamInput(
    "$finance-assistance",
    "destination",
    "",
  );
  const [tool, setTool] = useState(initialTool);
  const [importId, setImport] = useRamInput(
    "$finance-assistance",
    "import",
    initialImport,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingFile = useRef<PreviewFile | undefined>(undefined);
  const m = useExecutionMutation("$finance-intake-reserve");
  const list = useExecutionRead<{ items: FinanceIntake[] }>("/finance/intakes");
  const jobs = useExecutionRead<{ items: ReceiptJob[] }>(
    "/finance/receipt-extractions",
  );
  const authority = ["founder", "ceo", "admin", "finance"].includes(
    w.work?.me.role ?? "",
  );
  const ready = w.foreground && !!w.work;
  const sourceError = list.denied
    ? notAvailableText
    : error || m.error || list.error;
  const captured = [
    client.endpoint,
    w.company,
    w.session?.user.id,
    w.policyEpoch,
  ].join(":");
  const current = useRef(captured);
  const mutation = useRef(m);
  useLayoutEffect(() => {
    mutation.current = m;
  });
  useLayoutEffect(() => {
    current.current = captured;
    return () => {
      current.current = "";
    };
  }, [captured]);
  useEffect(() => {
    const clear = () => {
      pendingFile.current?.delete();
      pendingFile.current = undefined;
    };
    const stop = client.registerCancellation(clear);
    return () => {
      stop();
      clear();
    };
  }, []);
  useEffect(() => {
    if (!w.foreground) {
      pendingFile.current?.delete();
      pendingFile.current = undefined;
    }
  }, [w.foreground]);
  async function reserve(capture: boolean, purpose: "receipt" | "statement") {
    if (!ready || busy) return;
    const origin = captured;
    const intent = financeFileIntent(
      client.endpoint,
      w.company,
      w.session!.user.id,
      w.policyEpoch,
    );
    setBusy(true);
    let submitted = false;
    try {
      let selectedFile = pendingFile.current;
      let canonicalId = "";
      let payload = m.attempt?.payload;
      if (!payload) {
        if (capture) {
          payload = {
            capture: true,
            purpose: "receipt",
            destinationDepartmentId: department,
          };
        } else {
          const selected = await chooseFinanceFile(
            client.endpoint,
            w.company,
            w.session!.user.id,
            purpose,
          );
          if (!selected) return;
          selectedFile = selected;
          pendingFile.current = selected;

          const sha256 = await financePreviewHash(selected.uri);
          await authorizeFinanceFile(intent, purpose);
          if (current.current !== origin || pendingFile.current !== selected)
            throw Error("Company access changed.");
          payload = {
            purpose,
            fileName: selected.name,
            size: selected.size,
            sha256,
            ...(purpose === "receipt"
              ? { destinationDepartmentId: department }
              : {}),
          };
        }
      }
      if (current.current !== origin) throw Error("Company access changed.");
      submitted = true;
      await mutation.current.execute<FinanceIntake>(
        "/finance/intakes",
        payload,
        "POST",
        (r) => {
          canonicalId = r.id;
          setIntake(r.id);
        },
      );
      if (current.current !== origin) throw Error("Company access changed.");
      if (selectedFile) {
        const scope: CaptureScope = {
          serverOrigin: client.endpoint,
          companyId: w.company,
          userId: w.session!.user.id,
          targetKind: "finance_intake",
          targetId: canonicalId,
        };
        await authorizeCapture(scope);
        captureOwner(scope).select(selectedFile);
        pendingFile.current = undefined;
      }
    } catch (e) {
      if (
        current.current !== origin ||
        !submitted ||
        (e instanceof NativeApiError && [401, 403, 404].includes(e.status))
      ) {
        pendingFile.current?.delete();
        pendingFile.current = undefined;
      }
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Page scroll={false} safeBottom>
      {!ready ? (
        <Box>
          <ScreenHeading title="Finance assistance" />
          <Text style={ui.subtitle} accessibilityRole="progressbar">
            Checking current finance access…
          </Text>
        </Box>
      ) : w.work?.me.role === "viewer" ? (
        <EmptyState
          title="Finance access unavailable"
          description="Your role cannot access finance."
        />
      ) : (
        <>
          <FlatList
            data={list.data?.items ?? []}
            keyExtractor={(i) => i.id}
            contentContainerStyle={mobileUI.listContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            ListHeaderComponent={
              <Box style={copyStyle.stack}>
                <ScreenHeading
                  title="Finance assistance"
                  description="Review extracted receipt details and reconcile statement records."
                />
                <Surface>
                  <SectionHeading
                    title="Add a private receipt"
                    description="Select a destination department first. Review extracted details before creating a draft."
                  />
                  <Text style={copyStyle.text}>Receipt destination department</Text>
                  <Box style={ui.row}>
                    {w.work?.departments
                      .filter((d) => authority || d.id === w.work?.me.departmentId)
                      .map((d) => (
                        <Action
                          key={d.id}
                          title={d.name}
                          selected={department === d.id}
                          disabled={busy || !!m.attempt}
                          onPress={() => setDepartment(d.id)}
                        />
                      ))}
                  </Box>
                  {m.attempt && (
                    <Action
                      title="Retry same private reservation"
                      primary
                      busy={busy}
                      disabled={busy}
                      onPress={() =>
                        void reserve(
                          m.attempt!.payload.capture === true,
                          m.attempt!.payload.purpose as "receipt" | "statement",
                        )
                      }
                    />
                  )}
                  <Action
                    title="Choose receipt file"
                    primary={!m.attempt}
                    disabled={busy || !department || !!m.attempt}
                    onPress={() => void reserve(false, "receipt")}
                  />
                  <Action
                    title="Reserve receipt camera capture"
                    disabled={
                      busy ||
                      !department ||
                      (!!m.attempt && m.attempt.payload.capture !== true)
                    }
                    onPress={() => void reserve(true, "receipt")}
                  />
                </Surface>
                <SectionHeading
                  title="Review tools"
                  description="Statement review links records to payments already made."
                />
                <Box style={ui.row}>
                  {authority && (
                    <Action
                      title="Choose bank CSV"
                      disabled={busy || !!m.attempt}
                      onPress={() => void reserve(false, "statement")}
                    />
                  )}
                  <Action
                    title="Duplicate review"
                    onPress={() => setTool("duplicates")}
                  />
                  {authority && (
                    <Action
                      title="Statement reconciliation"
                      onPress={() => setTool("reconciliation")}
                    />
                  )}
                </Box>
                {busy && (
                  <Text accessibilityRole="progressbar" style={ui.subtitle}>
                    Preparing private source…
                  </Text>
                )}
                {!!sourceError && (
                  <StatusNotice tone="error">{sourceError}</StatusNotice>
                )}
                <SectionHeading title="Your current private sources" />
              </Box>
            }
            ListEmptyComponent={
              list.loading ? (
                <Text accessibilityRole="progressbar" style={ui.subtitle}>
                  Checking private sources…
                </Text>
              ) : list.ready ? (
                <EmptyState
                  title="No private sources"
                  description="Add a receipt or another supported file to begin a review."
                />
              ) : undefined
            }
            renderItem={({ item: i }) => (
              <Surface>
                <SectionHeading title={i.fileName || "Camera reservation"} />
                <Text style={ui.subtitle}>{i.state.replaceAll("_", " ")}</Text>
                <Action
                  title="Open current intake"
                  onPress={() => setIntake(i.id)}
                />
              </Surface>
            )}
            ListFooterComponent={
              <Box style={copyStyle.stack}>
                <SectionHeading title="Your extraction requests" />
                {jobs.data?.items.map((j) => (
                  <Action
                    key={j.id}
                    title={"Open " + j.status + " extraction"}
                    onPress={() => setJob(j.id)}
                  />
                ))}
                {jobs.ready && jobs.data?.items.length === 0 && (
                  <Text style={ui.subtitle}>No extraction requests yet.</Text>
                )}
                {!!jobs.error && (
                  <StatusNotice tone="error">
                    {jobs.denied ? notAvailableText : jobs.error}
                  </StatusNotice>
                )}
              </Box>
            }
          />
          {intake && !tool && !job && (
            <FinanceIntakeReview
              id={intake}
              onClose={() => setIntake("")}
              onExtracted={setJob}
              onStatement={() => setTool("statement")}
            />
          )}
          {job && (
            <FinanceReceiptReview
              jobId={job}
              onClose={() => setJob("")}
              onCreated={(id) => {
                setJob("");
                router.push({
                  pathname: "/expense/[id]",
                  params: { id, company: w.company },
                });
              }}
            />
          )}
          {tool === "statement" && intake && authority && (
            <FinanceStatementReview
              intakeId={intake}
              onClose={() => setTool("")}
              onImported={(id) => {
                setImport(id);
                setTool("reconciliation");
              }}
            />
          )}
          {tool === "duplicates" && (
            <FinanceDuplicateReview
              initialCandidate={initialCandidate}
              onClose={() => setTool("")}
            />
          )}
          {tool === "reconciliation" && authority && (
            <FinanceReconciliation
              initialRow={initialRow}
              initialImport={importId}
              onClose={() => setTool("")}
            />
          )}
        </>
      )}
    </Page>
  );
}
