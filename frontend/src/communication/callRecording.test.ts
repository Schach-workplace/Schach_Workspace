import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/callRecording';
import { registerCallRecordingCases } from '../../../shared/communication/callRecording.cases';
registerCallRecordingCases(it, expect, implementation);
