// Connect 2.0 T036 on web: the shared meeting time, form and parsing cases.
import { describe, expect, it } from 'vitest';
import { registerMeetingCases } from '../../../shared/communication/meetings.cases';

describe('shared meeting cases (web)', () => registerMeetingCases(it, expect));
