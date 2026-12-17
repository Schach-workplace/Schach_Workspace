// Connect 2.0 T042 on web: the shared breakout cases.
import { describe, expect, it } from 'vitest';
import { registerBreakoutCases } from '../../../shared/communication/breakouts.cases';

describe('shared breakout cases (web)', () => registerBreakoutCases(it, expect));
