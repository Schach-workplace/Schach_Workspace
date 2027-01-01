import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { companyPeople, everybody } from '../../../shared/communication/companyPeople';
import { request } from '../data/api';
import type { Person } from '../types';

const get = (path: string) => request<unknown>(path);

/** Every colleague of the company, for invitations and for the names in a meeting. */
export function useCompanyPeople(company: string) {
  const read = () => companyPeople.read(company);
  const list = useSyncExternalStore(companyPeople.subscribe, read, read);
  useEffect(() => void companyPeople.load(company, get), [company]);
  const retry = useCallback(() => void companyPeople.load(company, get, true), [company]);
  return { ...list, retry };
}

/**
 * Everybody a person can write to or take into a group, a channel or a space: the whole company, not only the own team
 * and department (owner, 1 January 2027). Without `me`; '' keeps everybody.
 */
export function useEverybody(company: string, known: readonly Person[], me = '') {
  const { people: directory, state, retry } = useCompanyPeople(company);
  const people = useMemo(() => everybody(known, directory, me), [known, directory, me]);
  return { people, failed: state === 'failed', retry };
}
