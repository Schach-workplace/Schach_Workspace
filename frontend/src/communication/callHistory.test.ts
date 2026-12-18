import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/callHistory';
import { registerCallHistoryCases } from '../../../shared/communication/callHistory.cases';
registerCallHistoryCases(it, expect, implementation);
