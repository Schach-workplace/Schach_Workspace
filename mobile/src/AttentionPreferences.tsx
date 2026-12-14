import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { AttentionPreference } from "../../shared/attention/types";
import { client, NativeApiError } from "./client";
import { Action, Sheet, ui } from "./ConnectUI";
import { StatusNotice, mobileUI } from "./MobileUI";
import { useActionNotice, useFeedback } from "./feedback";
import PersonPicker from "./PersonPicker";
import { useWorkspace } from "./Workspace";

const week = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export default function AttentionPreferences({
  onClose,
}: {
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [preferences, setPreferences] = useState<AttentionPreference | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useActionNotice();
  const feedback = useFeedback();
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const alive = useRef(false);
  const path = `/companies/${encodeURIComponent(w.company)}/attention/preferences`;

  useEffect(() => {
    alive.current = true;
    const signal = new AbortController();
    void client
      .request<{ preferences: AttentionPreference }>(
        path,
        "GET",
        undefined,
        signal.signal,
      )
      .then((result) => {
        if (!signal.signal.aborted) setPreferences(result.preferences);
      })
      .catch((failure: Error) => {
        if (!signal.signal.aborted) setError(failure.message);
      });
    return () => {
      alive.current = false;
      signal.abort();
    };
  }, [path, attempt]);

  function update(patch: Partial<AttentionPreference>) {
    setPreferences((current) => (current ? { ...current, ...patch } : current));
    setNotice("");
  }

  async function save() {
    if (!preferences || pending.current || !w.foreground) return;
    const current = client.generation;
    const active = () => alive.current && current === client.generation;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await client.request<{ preferences: AttentionPreference }>(
        path,
        "PATCH",
        preferences,
      );
      if (active()) {
        setPreferences(result.preferences);
        setNotice("Attention preferences saved.");
      }
    } catch (failure) {
      if (!active()) return;
      if (
        failure instanceof NativeApiError &&
        failure.status === 409 &&
        failure.code === "version_conflict"
      ) {
        setNotice(
          "These preferences changed elsewhere. Review the current values.",
          "warning",
        );
        setPreferences(null);
        setAttempt((value) => value + 1);
      } else {
        const message =
          failure instanceof Error
            ? failure.message
            : "Unable to save attention preferences.";
        setError(message);
        feedback(message, "error");
      }
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const clock = (
    label: string,
    key: "workingStart" | "workingEnd" | "quietStart" | "quietEnd",
  ) => (
    <View>
      <Text style={mobileUI.filterLabel}>{label}</Text>
      <TextInput
        style={ui.input}
        accessibilityLabel={label}
        placeholder="HH:MM"
        value={preferences?.[key] ?? ""}
        keyboardType="numbers-and-punctuation"
        maxLength={5}
        editable={!busy}
        onChangeText={(value) => update({ [key]: value })}
      />
    </View>
  );

  return (
    <Sheet title="Attention delivery preferences" busy={busy} onClose={onClose}>
      {!!notice && <StatusNotice>{notice}</StatusNotice>}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {!preferences &&
        (error ? (
          <Action
            title="Try again"
            onPress={() => {
              setError("");
              setAttempt((value) => value + 1);
            }}
          />
        ) : (
          <StatusNotice>Loading preferences…</StatusNotice>
        ))}
      {preferences && (
        <>
          <Text style={mobileUI.secondary}>
            Times use the company timezone ({w.work?.company.timezone}).
          </Text>
          <Action
            title="Enable working hours"
            selected={preferences.workingHoursEnabled}
            disabled={busy}
            onPress={() =>
              update({ workingHoursEnabled: !preferences.workingHoursEnabled })
            }
          />
          {preferences.workingHoursEnabled && (
            <>
              <Text style={mobileUI.filterLabel}>Working weekdays</Text>
              <View style={ui.row}>
                {week.map((day, index) => {
                  const number = index + 1;
                  const selected = preferences.workingDays.includes(number);
                  return (
                    <Action
                      key={day}
                      title={day}
                      selected={selected}
                      disabled={busy}
                      onPress={() =>
                        update({
                          workingDays: selected
                            ? preferences.workingDays.filter(
                                (value) => value !== number,
                              )
                            : [...preferences.workingDays, number],
                        })
                      }
                    />
                  );
                })}
              </View>
              {clock("Working hours start", "workingStart")}
              {clock("Working hours end", "workingEnd")}
            </>
          )}
          <Text style={mobileUI.sectionTitle} accessibilityRole="header">
            Quiet hours
          </Text>
          {clock("Quiet hours start", "quietStart")}
          {clock("Quiet hours end", "quietEnd")}
          <Action
            title="Disable quiet hours"
            disabled={
              busy || (!preferences.quietStart && !preferences.quietEnd)
            }
            onPress={() => update({ quietStart: "", quietEnd: "" })}
          />
          <Action
            title="Enable escalation"
            selected={preferences.escalationEnabled}
            disabled={busy}
            onPress={() =>
              update({ escalationEnabled: !preferences.escalationEnabled })
            }
          />
          {preferences.escalationEnabled && (
            <>
              <Text style={mobileUI.filterLabel}>Escalation after minutes</Text>
              <TextInput
                style={ui.input}
                accessibilityLabel="Escalation after minutes"
                value={
                  preferences.escalationAfterMinutes
                    ? String(preferences.escalationAfterMinutes)
                    : ""
                }
                keyboardType="number-pad"
                editable={!busy}
                onChangeText={(value) => {
                  if (/^\d*$/.test(value))
                    update({ escalationAfterMinutes: Number(value) });
                }}
              />
              <PersonPicker
                label="Escalation recipient"
                people={w.work?.people ?? []}
                excludeIds={w.session?.user.id ? [w.session.user.id] : []}
                includeViewers
                value={preferences.escalationUserId}
                disabled={busy}
                onChange={(escalationUserId) => update({ escalationUserId })}
              />
            </>
          )}
          <Action
            title="Save attention preferences"
            primary
            busy={busy}
            onPress={() => void save()}
          />
        </>
      )}
    </Sheet>
  );
}
