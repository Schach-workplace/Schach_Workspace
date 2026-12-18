// Connect 2.0 T037 on web: the shared meeting guest cases.
import { describe, expect, it } from 'vitest';
import { registerMeetingGuestCases } from '../../../shared/communication/meetingGuests.cases';

describe('shared meeting guest cases (web)', () => registerMeetingGuestCases(it, expect));
