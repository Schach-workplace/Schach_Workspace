import { useEffect, useState } from "react";
import { client } from "./client";
import {
  parseCommunicationReadiness,
  readinessPath,
  type CommunicationReadiness,
} from "../../shared/communication/readiness";

/**
 * Server-reported calling, scanning and push readiness for one company.
 * Null while unknown or unreadable; the server endpoints stay fail-closed.
 */
export function useCommunicationReadiness(company: string, enabled = true) {
  const key = client.endpoint + "|" + company;
  const [state, setState] = useState<{ key: string; value: CommunicationReadiness | null }>({
    key: "",
    value: null,
  });
  useEffect(() => {
    if (!enabled || !company) return;
    const generation = client.generation;
    let current = true;
    const settle = (value: CommunicationReadiness | null) => {
      if (current && generation === client.generation) setState({ key, value });
    };
    client
      .request<unknown>(readinessPath(company))
      .then((raw) => settle(parseCommunicationReadiness(raw)))
      .catch(() => settle(null));
    return () => {
      current = false;
    };
  }, [enabled, company, key]);
  return state.key === key ? state.value : null;
}
