import { expect, it } from 'vitest';
import * as devices from '../../../../shared/communication/callDevices';
import * as share from '../../../../shared/communication/callScreenShare';
import * as layout from '../../../../shared/communication/callLayout';
import * as interruptions from '../../../../shared/communication/callInterruptions';
import { registerCallDeviceCases } from '../../../../shared/communication/callDevices.cases';
// The native client registers the same cases (T032 parity).
registerCallDeviceCases(it, expect, { devices, share, layout, interruptions });
