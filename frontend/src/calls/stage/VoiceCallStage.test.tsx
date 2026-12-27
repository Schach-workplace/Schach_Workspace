// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const voice = vi.hoisted(() => ({ local: undefined as any, remote: [] as any[] }));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  useMaybeRoomContext: () => ({ localParticipant: voice.local }),
  useRemoteParticipants: () => voice.remote,
}));

import { VoiceCallStage } from './VoiceCallStage';

afterEach(() => {
  cleanup();
  voice.local = undefined;
  voice.remote = [];
});

it('renders only joined group participants and updates actual speaking and microphone state', () => {
  voice.local = { identity: 'self', name: 'Asha Rao', isMicrophoneEnabled: true, isSpeaking: false };
  voice.remote = [
    { identity: 'r1', name: 'Bimal Sen', isMicrophoneEnabled: true, isSpeaking: true },
    { identity: 'r2', name: 'Chet Sharma', isMicrophoneEnabled: false, isSpeaking: true },
  ];
  const { rerender } = render(<VoiceCallStage direct={false} peerName="Invited person" />);
  const list = screen.getByRole('list', { name: 'Joined participants' });
  const cards = within(list).getAllByRole('listitem');
  expect(cards).toHaveLength(3);
  expect(screen.getByText('3 participants')).toBeTruthy();
  expect(screen.queryByText('Invited person')).toBeNull();
  expect(within(cards[0]).getByText('Microphone on')).toBeTruthy();
  expect(within(cards[1]).getByText('Speaking')).toBeTruthy();
  expect(cards[1].getAttribute('data-speaking')).toBe('true');
  expect(within(cards[2]).getByText('Muted')).toBeTruthy();

  voice.remote[0].isSpeaking = false;
  voice.remote = [voice.remote[0], ...Array.from({ length: 14 }, (_, index) => ({
    identity: `person-${index}`, name: `Person ${index}`, isMicrophoneEnabled: true,
  }))];
  rerender(<VoiceCallStage direct={false} />);
  expect(screen.getByText('16 participants')).toBeTruthy();
  expect(within(list).getAllByRole('listitem')).toHaveLength(16);
  expect(within(cards[1]).getByText('Listening')).toBeTruthy();
  expect(cards[1].getAttribute('data-speaking')).toBe('false');
});

it('shows the direct peer and actual own microphone state without fabricating activity before they join', () => {
  voice.local = { identity: 'self', name: 'Asha Rao', isMicrophoneEnabled: false, isSpeaking: false };
  const { rerender } = render(<VoiceCallStage direct peerName="Bimal Sen" status={<span>00:21</span>} />);
  expect(screen.getByRole('heading', { name: 'Bimal Sen' })).toBeTruthy();
  expect(screen.getByText('Waiting for participant')).toBeTruthy();
  expect(screen.getByText('00:21')).toBeTruthy();
  expect(screen.getByText('Muted')).toBeTruthy();
  expect(screen.queryByText('Speaking')).toBeNull();

  voice.remote = [{ identity: 'opaque-grant-identity', isMicrophoneEnabled: true, isSpeaking: true }];
  rerender(<VoiceCallStage direct peerName="Bimal Sen" status={<span>00:22</span>} />);
  expect(screen.queryByText('Waiting for participant')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Bimal Sen' })).toBeTruthy();
  expect(screen.queryByText('opaque-grant-identity')).toBeNull();
  expect(screen.getByText('Speaking')).toBeTruthy();
  expect(screen.getByText('00:22')).toBeTruthy();
});
