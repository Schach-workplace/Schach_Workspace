// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createPushToTalkController } from '../../../shared/communication/huddles';
import { usePushToTalkKeyboard, webPushToTalkEnvironment } from './pushToTalk';
import { deviceMicrophoneSwitch } from '../calls/devices/microphoneSwitch';

describe('web push-to-talk', () => {
  it('is unavailable on a touch-only device', () => {
    expect(webPushToTalkEnvironment((q) => q === '(pointer: coarse)')).toEqual({ touchOnly: true });
    expect(webPushToTalkEnvironment((q) => q === '(any-pointer: fine)')).toEqual({ touchOnly: false });
    expect(webPushToTalkEnvironment(() => false)).toEqual({ touchOnly: false });
  });

  it('holds Space to talk and releases on blur, never inside a text field', async () => {
    const setMicrophoneEnabled = vi.fn(async (_enabled: boolean) => undefined);
    const controller = createPushToTalkController(deviceMicrophoneSwitch({ localParticipant: { setMicrophoneEnabled } }));
    await controller.setEnabled(true);
    const { unmount } = renderHook(() => usePushToTalkKeyboard(controller, true));
    const input = document.createElement('input');
    document.body.appendChild(input);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    });
    expect(controller.talking).toBe(false);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    });
    expect(controller.talking).toBe(true);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    });
    expect(controller.talking).toBe(false);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      window.dispatchEvent(new Event('blur'));
    });
    expect(controller.talking).toBe(false);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    });
    unmount();
    await Promise.resolve();
    expect(controller.talking).toBe(false);
    expect(setMicrophoneEnabled.mock.calls.map((c) => c[0])).toEqual([false, true, false, true, false, true, false]);
    input.remove();
  });
});
