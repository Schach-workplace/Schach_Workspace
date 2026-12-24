import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { waveformLimit, type VoiceWaveform } from "../../../../../shared/communication/waveform";
import { client } from "../../../client";
import { DecodeVoiceWaveform } from "./DecodeVoiceWaveform";

type Job = {
  id: string;
  url: string;
  token: string;
  receive: (waveform: VoiceWaveform | null) => void;
};

const Queue = createContext<(job: Job) => () => void>(() => () => {});

// Stands once around a conversation and works out the length of its voice notes, one after the other
export function VoiceWaveforms({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const remove = useCallback((job: Job) => setJobs(previous => previous.filter(item => item !== job)), []);
  const enqueue = useCallback((job: Job) => {
    if (Platform.OS === "web" || requireOptionalNativeModule("ExpoDomWebViewModule"))
      setJobs(previous => [...previous, job]);
    return () => remove(job);
  }, [remove]);
  const job = jobs[0];
  return (
    <Queue.Provider value={enqueue}>
      {children}
      {job && <WaveformDecoder key={job.id} job={job} remove={remove} />}
    </Queue.Provider>
  );
}

// Length and sound picture of one voice note, or null while they are not known
export function useVoiceWaveform(url: string, token: string, size?: number) {
  const enqueue = useContext(Queue);
  const [result, setResult] = useState<{ url: string; token: string; data: VoiceWaveform | null }>();
  useEffect(() => {
    if (!size || size > waveformLimit || !token) return;
    return enqueue({ id: randomUUID(), url, token, receive: (data) => setResult({ url, token, data }) });
  }, [enqueue, size, token, url]);
  return result?.url === url && result.token === token ? result.data : null;
}

function WaveformDecoder({ job, remove }: { job: Job; remove: (job: Job) => void }) {
  const [data, setData] = useState("");
  const finish = useCallback((waveform: VoiceWaveform | null) => {
    if (client.token === job.token) job.receive(waveform);
    remove(job);
  }, [job, remove]);

  useEffect(() => {
    let current = true;
    const file = new File(Paths.cache, "voice-waveform-" + randomUUID());
    const timeout = setTimeout(() => {
      if (current) finish(null);
    }, 12000);
    async function load() {
      try {
        const copy = await File.downloadFileAsync(job.url, file, {
          headers: { Authorization: "Bearer " + job.token },
        });
        if (!current) return;
        if (copy.size > waveformLimit || client.token !== job.token) {
          finish(null);
          return;
        }
        const content = await copy.base64();
        if (current) setData(content);
      } catch {
        if (current) finish(null);
      } finally {
        if (file.exists) file.delete();
      }
    }
    void load().catch(() => {});
    return () => {
      current = false;
      clearTimeout(timeout);
    };
  }, [finish, job]);

  if (!data) return null;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.hidden}>
      <DecodeVoiceWaveform data={data} onDecoded={finish} />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0 },
});
