import { useEffect, useState } from "react";
import { client } from "./client";
import {
  capabilityKey,
  composerFormat,
  parseMessageCapabilities,
  recallMessageCapabilities,
  rememberMessageCapabilities,
  type MessageCapabilities,
} from "../../shared/communication/messageCapabilities";

/**
 * Connect 2.0 T021.01: the message format this app may send, negotiated with
 * GET connect/v2/capabilities. Until the server answers (or against an older
 * server) composers send legacy plain text without a format field. The answer
 * is kept in the shared store that the Connect scope reset clears.
 */
export function useMessageFormat(companyId: string, userId: string): string | undefined {
  return composerFormat(useConnectCapabilities(companyId, userId));
}

/**
 * The negotiated Connect capabilities (formats, T024 storage, T027 scheduled
 * send and forwarding), or null until the server answers or against an older
 * server, which advertises nothing.
 */
export function useConnectCapabilities(companyId: string, userId: string): MessageCapabilities | null {
  const key = capabilityKey({ serverOrigin: client.endpoint, companyId, userId });
  const [, setAnswered] = useState(0);
  useEffect(() => {
    if (!companyId || !userId || recallMessageCapabilities(key)) return;
    let live = true;
    client
      .requestCapabilities<unknown>(companyId)
      .then((raw) => {
        if (!live) return;
        rememberMessageCapabilities(key, parseMessageCapabilities(raw));
        setAnswered((n) => n + 1);
      })
      .catch(() => {
        // An older server or a network error: keep sending plain text.
      });
    return () => {
      live = false;
    };
  }, [key, companyId, userId]);
  return companyId && userId ? recallMessageCapabilities(key) : null;
}
