import { it, expect } from 'vitest';
import * as workLinks from '../../../shared/communication/workLinks';
import { registerWorkLinksCases } from '../../../shared/communication/workLinks.cases';
registerWorkLinksCases(it, expect, workLinks);
