// Connect 2.0 T039 on web: the shared meeting moderation cases.
import { describe, expect, it } from 'vitest';
import { registerMeetingModerationCases } from '../../../shared/communication/meetingModeration.cases';

describe('shared meeting moderation cases (web)', () => registerMeetingModerationCases(it, expect));
