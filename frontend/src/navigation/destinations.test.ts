import { describe, expect, it } from 'vitest';
import {
  destinationHash,
  destinationURL,
  parseLegacyDestination,
  parseWorkspaceLocation,
} from './destinations';

describe('workspace destinations', () => {
  it('normalizes legacy record links with explicit scope before remembered scope', () => {
    const destination = parseLegacyDestination('#/tasks?task=shared-ID&company=company-a');
    expect(destination).toMatchObject({
      kind: 'member',
      view: 'tasks',
      companyId: 'company-a',
      recordId: 'shared-ID',
    });
    expect(destination && destinationURL(destination, 'company-b')).toBe(
      '/w/company-a/tasks/shared-ID',
    );
    expect(parseWorkspaceLocation(new URL('https://qa.test/w/company-a/tasks/shared-ID'))).toEqual(
      destination,
    );
  });

  it('preserves report and Connect parameters with canonical scope', () => {
    const report = parseLegacyDestination('#report?job=j_2&company=company-a');
    const connect = parseLegacyDestination(
      '#connect?board=bd_1&conversation=room_1&company=company-a',
    );
    expect(report && destinationURL(report)).toBe('/w/company-a/reports?job=j_2');
    expect(report?.kind === 'member' && destinationHash(report)).toBe(
      '#report?job=j_2&company=company-a',
    );
    expect(connect && destinationURL(connect)).toBe(
      '/w/company-a/connect?conversation=room_1&board=bd_1',
    );
  });

  it('keeps guest, reset and invitation values only in the fragment', () => {
    for (const [hash, path] of [
      ['#/meet?invite=cmg_token', '/meet'],
      ['#/external?invite=xgi_token', '/external'],
      ['#/reset-password?token=reset_token', '/sign-in'],
      ['#/invitation?token=invite_token', '/sign-in'],
      ['#connect?roomInvite=room_token&company=team-a', '/w/team-a/connect'],
    ]) {
      const destination = parseLegacyDestination(hash);
      const url = new URL(destinationURL(destination!), 'https://qa.test');
      expect(url.pathname).toBe(path);
      expect(url.search).toBe('');
      expect(url.hash).toContain('token');
      expect(parseWorkspaceLocation(url)).toEqual(destination);
    }
    const unsafe = parseWorkspaceLocation(
      new URL('https://qa.test/w/team-a/connect?roomInvite=room_token'),
    );
    expect(unsafe && destinationURL(unsafe)).toBe('/w/team-a/connect');
  });

  it('does not treat out-of-app paths or malformed IDs as record targets', () => {
    expect(parseLegacyDestination('#//other.test/tasks')).toBeUndefined();
    expect(parseLegacyDestination('#tasks?task=..%2Fprivate')).toMatchObject({
      recordId: undefined,
    });
    expect(parseWorkspaceLocation(new URL('https://qa.test/w/team-a/tasks#unknown'))).toMatchObject(
      {
        kind: 'member',
        view: 'overview',
        companyId: 'team-a',
      },
    );
    expect(
      parseWorkspaceLocation(new URL('https://qa.test/w/team-a/tasks/invalid%2Frecord')),
    ).toMatchObject({
      kind: 'member',
      view: 'overview',
      companyId: 'team-a',
      recordId: undefined,
    });
  });

  it('accepts short client entries, but a search parameter cannot override a scoped path', () => {
    const url = new URL('https://qa.test/w/team-a/projects/p_1?company=team-b');
    expect(parseWorkspaceLocation(url)).toMatchObject({ companyId: 'team-a', recordId: 'p_1' });
    expect(parseWorkspaceLocation(new URL('https://qa.test/projects/p_1'))).toMatchObject({
      recordId: 'p_1',
    });
    url.hash = '#report?company=team-b&snapshot=s1';
    expect(parseWorkspaceLocation(url)).toMatchObject({ companyId: 'team-b', view: 'reports' });
  });
});
