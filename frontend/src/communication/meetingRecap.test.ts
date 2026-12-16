import { it, expect } from 'vitest';
import * as meetingRecap from '../../../shared/communication/meetingRecap';
import { registerMeetingRecapCases } from '../../../shared/communication/meetingRecap.cases';
registerMeetingRecapCases(it, expect, meetingRecap);
