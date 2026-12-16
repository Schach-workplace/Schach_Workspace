import { it, expect } from 'vitest';
import * as scheduling from '../../../shared/communication/scheduling';
import { registerSchedulingCases } from '../../../shared/communication/scheduling.cases';
registerSchedulingCases(it, expect, scheduling);
