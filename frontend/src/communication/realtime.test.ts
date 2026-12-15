import { it, expect } from 'vitest';
import * as implementation from '../../../shared/communication/realtime';
import { registerRealtimeCases } from '../../../shared/communication/realtime.cases';
registerRealtimeCases(it, expect, implementation);
