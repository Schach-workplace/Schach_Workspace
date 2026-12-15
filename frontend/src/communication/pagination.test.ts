import { it, expect } from 'vitest';
import * as implementation from '../../../shared/communication/pagination';
import { registerPaginationCases } from '../../../shared/communication/pagination.cases';
registerPaginationCases(it, expect, implementation);
