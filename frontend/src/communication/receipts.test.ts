import { it, expect } from 'vitest';
import * as receipts from '../../../shared/communication/receipts';
import * as realtime from '../../../shared/communication/realtime';
import { registerReceiptCases } from '../../../shared/communication/receipts.cases';
registerReceiptCases(it, expect, { receipts, realtime });
