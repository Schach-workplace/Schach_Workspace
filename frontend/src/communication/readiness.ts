import { useEffect, useState } from 'react';
import { communicationRequest } from './api';
import {
  parseCommunicationReadiness,
  type CommunicationReadiness,
} from '../../../shared/communication/readiness';

/** Server-reported readiness for the current company; null while unknown or unreadable. */
export function useCommunicationReadiness(company: string) {
  const [state, setState] = useState<{ company: string; value: CommunicationReadiness | null }>({
    company: '',
    value: null,
  });
  useEffect(() => {
    if (!company) return;
    let current = true;
    communicationRequest<unknown>(company, '/communication/readiness')
      .then((raw) => {
        if (current) setState({ company, value: parseCommunicationReadiness(raw) });
      })
      .catch(() => {
        if (current) setState({ company, value: null });
      });
    return () => {
      current = false;
    };
  }, [company]);
  return state.company === company ? state.value : null;
}
