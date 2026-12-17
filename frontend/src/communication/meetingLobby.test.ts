// Connect 2.0 T038 on web: the shared lobby and prejoin cases.
import { describe, expect, it } from 'vitest';
import { registerMeetingLobbyCases } from '../../../shared/communication/meetingLobby.cases';

describe('shared meeting lobby cases (web)', () => registerMeetingLobbyCases(it, expect));
