import { it, expect } from 'vitest';
import * as implementation from '../../../shared/communication/threads';
import { registerThreadCases } from '../../../shared/communication/threads.cases';
registerThreadCases(it, expect, implementation);
