import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/callMedia';
import * as lifecycle from '../../../shared/communication/callLifecycle';
import { registerCallMediaCases } from '../../../shared/communication/callMedia.cases';
// The native client registers the same cases (T029 parity).
registerCallMediaCases(it, expect, implementation, lifecycle);
