// M4-T09.4: one file of a task. A photo and a text show in the app. For a PDF the page shows name, type and size
// and opens it in another app. The file is read from the task, so nothing shows after the access is gone.
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { client } from "../../client";
import { formatFileSize } from "../../../../shared/communication/channelFiles";
import { FileView } from "../../ui/FileView";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { ScreenState } from "../../ui/ScreenState";
import { downloadPath } from "../chat/logic/mediaDownload";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { accessLost, CHECK_CONNECTION, failedMessage } from "./taskErrors";
import type { TaskFile } from "./types";
import { useTaskDetail } from "./useTaskDetail";

export type ProofScreenProps = { id: string; fileId: string };

const NOT_OPENED = "Could not open the file";
/** A longer text makes the page slow. It opens in another app. */
const TEXT_LIMIT = 200_000;

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  txt: "text/plain",
  csv: "text/csv",
  pdf: "application/pdf",
};
const endingOf = (name: string) => /\.([a-z0-9]{2,5})$/i.exec(name)?.[1].toLowerCase() ?? "";
/** Older answers of the server have no type, so the end of the name says it. */
export const fileMime = ({ mimeType, fileName }: Pick<TaskFile, "mimeType" | "fileName">) =>
  mimeType ?? MIME[endingOf(fileName)] ?? "application/octet-stream";

export function ProofScreen({ id, fileId }: ProofScreenProps) {
  const w = useWorkspace();
  const { task, loading, failure, load } = useTaskDetail(w, id, { keepShown: true });
  const file = task?.attachments.find((one) => one.id === fileId);
  const about = file
    ? [endingOf(file.fileName).toUpperCase(), file.size === undefined ? "" : formatFileSize(file.size)]
        .filter(Boolean)
        .join(", ")
    : "";
  const back = () => router.dismissTo({ pathname: "/task/[id]", params: { id, company: w.company } });
  return (
    <PageFrame
      page="/task/proof"
      id={id}
      title={file?.fileName ?? "File"}
      subtitle={about || undefined}
      offlineTitle="This file needs internet"
      scroll={false}
    >
      {file ? (
        <OneFile key={file.id} file={file} about={about} path={`/companies/${w.company}/attachments/${file.id}`} />
      ) : loading ? (
        <Loading label="Loading the file" />
      ) : task ? (
        <ScreenState
          icon={icons.document}
          title="This file is not there"
          detail="Look at the files of the task."
          action={{ label: "Open the task", onPress: back }}
        />
      ) : accessLost(failure) ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot open this task"
          detail="It was removed, or you have no access to it."
          action={{
            label: "Back to Tasks",
            onPress: () => router.dismissTo({ pathname: "/(tabs)/work", params: { company: w.company } }),
          }}
        />
      ) : (
        <ScreenState
          icon={icons.failed}
          title={NOT_OPENED}
          detail={CHECK_CONNECTION}
          action={{ label: "Try again", icon: icons.retry, onPress: () => void load() }}
        />
      )}
    </PageFrame>
  );
}

function OneFile({ file, about, path }: { file: TaskFile; about: string; path: string }) {
  const say = useMessage();
  const mimeType = fileMime(file);
  const isText = mimeType.startsWith("text/") && (file.size ?? 0) <= TEXT_LIMIT;
  const [words, setWords] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [run, setRun] = useState(0);
  const uri = `${client.endpoint}/api${path}`;
  const headers = { Authorization: "Bearer " + client.token };

  useEffect(() => {
    if (!isText) return;
    let live = true;
    const stop = new AbortController();
    const generation = client.generation;
    fetch(`${client.endpoint}/api${path}`, {
      headers: { Authorization: "Bearer " + client.token },
      signal: stop.signal,
    })
      .then((answer) => {
        if (!answer.ok) throw new Error(NOT_OPENED);
        return answer.text();
      })
      .then((value) => {
        if (live && generation === client.generation) setWords(value);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      stop.abort();
    };
  }, [isText, path, run]);

  // The sheet of the phone opens or shares the file
  async function open() {
    const generation = client.generation;
    try {
      await downloadPath(path, file.id);
    } catch (error) {
      if (generation === client.generation)
        say({ ...failedMessage(error, NOT_OPENED, () => void open()), detail: CHECK_CONNECTION });
    }
  }

  if (isText && failed)
    return (
      <ScreenState
        icon={icons.failed}
        title={NOT_OPENED}
        detail={CHECK_CONNECTION}
        action={{
          label: "Try again",
          icon: icons.retry,
          onPress: () => {
            setFailed(false);
            setRun(run + 1);
          },
        }}
      />
    );
  if (isText && words === null) return <Loading label="Loading the file" />;
  return (
    <FileView
      file={{
        name: file.fileName,
        mimeType,
        size: about || undefined,
        ...(mimeType.startsWith("image/") ? { uri, headers } : {}),
        ...(words === null ? {} : { text: words }),
      }}
      onOpen={() => void open()}
    />
  );
}
