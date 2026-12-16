import { it, expect } from 'vitest';
import * as search from '../../../shared/communication/search';
import { registerSearchCases } from '../../../shared/communication/search.cases';
registerSearchCases(it, expect, search);
