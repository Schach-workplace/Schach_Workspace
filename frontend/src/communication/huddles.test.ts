import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/huddles';
import { registerHuddleCases } from '../../../shared/communication/huddles.cases';
registerHuddleCases(it, expect, implementation);
