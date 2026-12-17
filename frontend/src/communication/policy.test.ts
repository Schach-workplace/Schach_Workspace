import { it, expect } from 'vitest';
import * as policy from '../../../shared/communication/policy';
import { registerPolicyCases } from '../../../shared/communication/policy.cases';
registerPolicyCases(it, expect, policy);
