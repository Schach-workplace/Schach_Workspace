import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/callLifecycle';
import { registerCallLifecycleCases } from '../../../shared/communication/callLifecycle.cases';
registerCallLifecycleCases(it, expect, implementation);
