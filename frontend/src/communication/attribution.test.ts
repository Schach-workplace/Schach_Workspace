import { it, expect } from 'vitest';
import * as attribution from '../../../shared/communication/attribution';
import { registerAttributionCases } from '../../../shared/communication/attribution.cases';
registerAttributionCases(it, expect, attribution);
