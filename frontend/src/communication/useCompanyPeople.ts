import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { companyPeople } from '../../../shared/communication/companyPeople';
import { request } from '../data/api';

const get = (path: string) => request<unknown>(path);

/** Every colleague of the company, for invitations and for the names in a meeting. */
export function useCompanyPeople(company: string) {
  const read = () => companyPeople.read(company);
  const list = useSyncExternalStore(companyPeople.subscribe, read, read);
  useEffect(() => void companyPeople.load(company, get), [company]);
  const retry = useCallback(() => void companyPeople.load(company, get, true), [company]);
  return { ...list, retry };
}
