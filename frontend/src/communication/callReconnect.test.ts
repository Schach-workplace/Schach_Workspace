import { DisconnectReason } from 'livekit-client';
import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/callReconnect';
import { registerCallReconnectCases } from '../../../shared/communication/callReconnect.cases';

registerCallReconnectCases(it, expect, implementation);

it('keeps the shared disconnect reasons equal to the installed livekit-client enum', () => {
  for (const [name, value] of Object.entries(implementation.CALL_DISCONNECT_REASON)) {
    expect(DisconnectReason[name as keyof typeof DisconnectReason]).toBe(value);
  }
});
