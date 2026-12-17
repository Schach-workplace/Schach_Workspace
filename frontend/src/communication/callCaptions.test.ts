import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/callCaptions';
import { registerCallCaptionsCases } from '../../../shared/communication/callCaptions.cases';
registerCallCaptionsCases(it, expect, implementation);
