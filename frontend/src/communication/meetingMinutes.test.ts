import { it, expect } from 'vitest';
import * as meetingMinutes from '../../../shared/communication/meetingMinutes';
import { registerMeetingMinutesCases } from '../../../shared/communication/meetingMinutes.cases';
registerMeetingMinutesCases(it, expect, meetingMinutes);
