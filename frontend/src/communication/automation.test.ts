import { it, expect } from 'vitest';
import * as automation from '../../../shared/communication/automation';
import { registerAutomationCases } from '../../../shared/communication/automation.cases';
registerAutomationCases(it, expect, automation);
