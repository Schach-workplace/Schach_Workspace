// @vitest-environment happy-dom
// T052 on web: who sees, invites and ends external access, the tenant switch,
// and the external labels of the channel and its authors.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body?: unknown }[],
  answer: (_path: string, _method: string, _body?: unknown): unknown => ({}),
}));
vi.mock('../data/api', async (original) => {
  const actual = await original<typeof import('../data/api')>();
  return {
    ...actual,
    request: vi.fn(async (path: string, options: { method?: string; body?: unknown } = {}) => {
      const method = options.method ?? 'GET';
      api.calls.push({ path, method, body: options.body });
      return api.answer(path, method, options.body);
    }),
  };
});
const fixture = vi.hoisted(() => ({ chat: {} as any }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    companyId: 'company',
    session: { user: { id: 'me' } },
    mode: 'api',
    refresh: vi.fn(),
    data: {
      me: { id: 'me', name: 'Me', role: 'member' },
      people: [{ id: 'me', name: 'Me', active: true }],
      departments: [],
      projects: [],
      company: { timezone: 'UTC' },
      expenseCategories: [],
    },
  }),
}));
vi.mock('./store', () => ({ useCommunication: () => fixture.chat }));
vi.mock('./Calls', () => ({ default: ({ children }: { children: () => unknown }) => children() }));
vi.mock('./readiness', () => ({ useCommunicationReadiness: () => ({ readiness: null, recheck: async () => null }) }));
vi.mock('./MediaComposer', () => ({ default: () => null }));
vi.mock('./ConversationSettings', () => ({ default: () => null }));

import { ApiError } from '../data/api';
import ExternalChannelsAdmin from '../components/ExternalChannelsAdmin';
import Connect from './Connect';
import ExternalGuests from './ExternalGuests';

const vera = { id: 'xguest_1', name: 'Vera Vendor', organization: 'Vendor Ltd', state: 'active', expiresAt: '2027-01-16T00:00:00Z' };
const list = (extra: object = {}) => ({ guests: [vera], canManage: false, canInvite: false, maxDays: 90, defaultDays: 30, ...extra });
const mount = (onChanged = vi.fn()) => {
  render(<ExternalGuests company="company" conversationId="chan" fullHistoryAllowed onChanged={onChanged} />);
  return onChanged;
};

beforeEach(() => {
  api.calls = [];
  api.answer = () => ({});
});
afterEach(cleanup);

describe('external guests of a channel', () => {
  it('shows nothing while external sharing is off', async () => {
    api.answer = () => {
      throw new ApiError('Not found', 404, 'not_found');
    };
    mount();
    await waitFor(() => expect(api.calls).toHaveLength(1));
    expect(screen.queryByText('People outside the company')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets a member see the guests but change nothing', async () => {
    api.answer = () => list();
    mount();
    const guests = await screen.findByRole('list', { name: 'External guests' });
    expect(guests.textContent).toContain('Vera Vendor');
    expect(guests.textContent).toContain('External · Vendor Ltd');
    expect(screen.queryByRole('button', { name: /End access/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Create invitation link/ })).toBeNull();
  });

  it('invites one named person and shows the link once', async () => {
    const url = 'https://h/#/external?invite=xgi_' + 'a'.repeat(64);
    api.answer = (_path, method) =>
      method === 'POST' ? { guest: { ...vera, state: 'invited' }, url, token: 'x' } : list({ guests: [], canManage: true, canInvite: true });
    const changed = mount();
    fireEvent.click(await screen.findByRole('button', { name: /Create invitation link/ }));
    expect(screen.getByRole('alert').textContent).toContain('name');
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Vera Vendor ' } });
    fireEvent.change(screen.getByLabelText('Organization'), { target: { value: 'Vendor Ltd' } });
    fireEvent.click(screen.getByRole('button', { name: /Create invitation link/ }));
    const link = (await screen.findByLabelText('Invitation link')) as HTMLInputElement;
    expect(link.value).toBe(url);
    expect(api.calls.find((c) => c.method === 'POST')).toEqual({
      path: '/companies/company/conversations/chan/external-guests',
      method: 'POST',
      body: { name: 'Vera Vendor', organization: 'Vendor Ltd', expiresInDays: 30, history: 'from_acceptance' },
    });
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('ends access only after a confirmation', async () => {
    api.answer = (_path, method) => (method === 'POST' ? { guest: vera } : list({ canManage: true }));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'End access of Vera Vendor' }));
    expect(api.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'End access now' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST')?.path).toBe(
        '/companies/company/conversations/chan/external-guests/xguest_1/revoke',
      ),
    );
  });
});

describe('the tenant switch', () => {
  it('is shown to admins only and reports its state', async () => {
    let on = false;
    api.answer = (_path, method, body) => {
      if (method === 'PUT') on = (body as { enabled: boolean }).enabled;
      return { features: { externalChannels: on }, canManage: true };
    };
    render(<ExternalChannelsAdmin company="company" />);
    const box = (await screen.findByRole('checkbox', { name: 'External shared channels' })) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await waitFor(() => expect(box.checked).toBe(true));
    expect(api.calls.at(-1)).toEqual({
      path: '/companies/company/connect/v2/features/external_channels',
      method: 'PUT',
      body: { enabled: true },
    });
    cleanup();
    api.answer = () => ({ features: { externalChannels: true }, canManage: false });
    render(<ExternalChannelsAdmin company="company" />);
    await waitFor(() => expect(api.calls.at(-1)?.method).toBe('GET'));
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('external labels in Connect', () => {
  const room = { id: 'chan', companyId: 'company', title: 'Launch', kind: 'channel', public: false, archived: false, forwarding: 'deny', version: 1, createdBy: 'me', createdAt: '2026-12-01T00:00:00Z' };
  const message = (extra: object) => ({ id: 'm1', conversationId: 'chan', clientMessageId: 'c', body: 'Our quote', replyToId: '', sequence: 1, revision: 1, removed: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', ...extra });
  const open = (conversation: object, messages: object[]) => {
    fixture.chat = {
      conversations: [conversation],
      selected: 'chan',
      conversation,
      members: [{ userId: 'me', role: 'member', active: true, historyFromSequence: 1, epoch: 1, readSequence: 0 }],
      messages,
      connected: false,
      error: '',
      privacyEpoch: 0,
      listHasMore: false,
      hasMore: false,
      select: vi.fn(),
      refresh: vi.fn(),
      refreshList: vi.fn(async () => {}),
      command: vi.fn(async () => ({ conversations: [] })),
    };
    render(<Connect />);
  };

  it('labels the channel, the person posting into it and every external author', async () => {
    open({ ...room, externalShared: true }, [
      message({ senderId: 'xguest_1', external: { name: 'Vera Vendor', organization: 'Vendor Ltd' } }),
    ]);
    expect((await screen.findByRole('heading', { name: /Launch/ })).textContent).toContain('Shared externally');
    expect(document.querySelector('.connect-conversation small')!.textContent).toContain('Shared externally');
    expect(screen.getByRole('note').textContent).toContain('People outside your company can read this channel');
    const article = document.querySelector('.connect-messages article') as HTMLElement;
    expect(within(article).getByText('Vera Vendor')).toBeTruthy();
    expect(within(article).getByText('External · Vendor Ltd')).toBeTruthy();
    expect(article.textContent).not.toContain('Company member');
  });

  it('labels nothing in an ordinary channel', async () => {
    open(room, [message({ senderId: 'u2' })]);
    expect((await screen.findByRole('heading', { name: 'Launch' })).textContent).not.toContain('externally');
    expect(screen.queryByRole('note')).toBeNull();
    expect(document.querySelector('.connect-external-badge')).toBeNull();
  });
});
