import { it, expect } from 'vitest';
import * as spaces from '../../../shared/communication/spaces';
import { registerSpacesCases } from '../../../shared/communication/spaces.cases';
registerSpacesCases(it, expect, spaces);
