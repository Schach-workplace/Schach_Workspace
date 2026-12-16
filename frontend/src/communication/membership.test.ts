import { it, expect } from 'vitest';
import * as membership from '../../../shared/communication/membership';
import { registerMembershipCases } from '../../../shared/communication/membership.cases';
registerMembershipCases(it, expect, membership);
