import { it, expect } from 'vitest';
import * as history from './history';
import * as drafts from './drafts';
import { registerReplayCases } from '../../../shared/communication/replay.cases';
registerReplayCases(it, expect, { history, drafts });
