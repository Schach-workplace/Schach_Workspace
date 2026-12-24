// M11-T04.1: the devices that are signed in, for the old view (Devices in the old AccountScreen) and DevicesScreen.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { client } from "../../../client";

export interface Device {
  id: string;
  name: string;
  platform: string; // ios, android or web
  active: boolean;
  createdAt?: string;
  lastSeenAt?: string;
}

/** The device was signed out or removed by somebody else. The list is read again already. */
export const deviceChanged = (error: unknown) =>
  ["not_found", "version_conflict"].includes((error as { code?: string }).code ?? "") ||
  [404, 409].includes((error as { status?: number }).status ?? 0);

export interface DevicesOptions {
  userId: string | undefined;
  /** Changes with the person, the company, the rights and when the app goes to the back. Then the list goes. */
  scope: string;
  foreground: boolean;
  /** The ID of this phone, from the workspace. "" while it is not registered. */
  thisDevice: string;
  /** Reads the list at once. The old view waits for its button. */
  auto?: boolean;
}

const readList = async () => (await client.request<{ devices?: Device[] }>("/devices", "GET", undefined)).devices ?? [];

export function useDevices({ userId, scope, foreground, thisDevice, auto = false }: DevicesOptions) {
  const [devices, setDevices] = useState<Device[]>();
  const [error, setError] = useState<Error>();
  const [attempt, setAttempt] = useState(0);

  const [seen, setSeen] = useState(scope);
  if (seen !== scope) {
    setSeen(scope);
    setDevices(undefined);
    setError(undefined);
  }
  const latest = useRef("");
  useLayoutEffect(() => {
    latest.current = scope;
    return () => {
      latest.current = "";
    };
  }, [scope]);

  useEffect(() => {
    if (!auto || !foreground || !userId) return;
    let live = true;
    readList().then(
      (list) => {
        if (live) setDevices(list);
      },
      (problem: Error) => {
        if (live) setError(problem);
      },
    );
    return () => {
      live = false;
    };
  }, [auto, scope, foreground, userId, attempt]);

  /** An answer for another person, company or right is never used. */
  async function guarded<T>(work: () => Promise<T>): Promise<T> {
    if (!foreground || !userId || latest.current !== scope) throw Error("Check current account access.");
    const generation = client.generation;
    const value = await work();
    if (latest.current !== scope || client.generation !== generation) throw Error("Account access changed.");
    return value;
  }
  async function read() {
    const list = await guarded(readList);
    setDevices(list);
    setError(undefined);
  }

  return {
    /** undefined: not read yet, or not read because of `error`. */
    devices: devices?.map((device) => ({ ...device, thisPhone: !!thisDevice && device.id === thisDevice })),
    error,
    readAgain: () => {
      setDevices(undefined);
      setError(undefined);
      setAttempt((n) => n + 1);
    },
    read,
    /** Ends the sign-in of one device in every company. When it changed meanwhile, the list is read again. */
    signOut: async (id: string) => {
      try {
        await guarded(() => client.request(`/devices/${id}/revoke`, "POST", {}));
      } catch (problem) {
        if (deviceChanged(problem)) await read().catch(() => undefined);
        throw problem;
      }
      setDevices((list) => list?.map((device) => (device.id === id ? { ...device, active: false } : device)));
    },
  };
}
