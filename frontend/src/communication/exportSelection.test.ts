import { it, expect } from 'vitest';
import * as exportSelection from '../../../shared/communication/exportSelection';
import * as reactions from '../../../shared/communication/reactions';
import { registerExportSelectionCases } from '../../../shared/communication/exportSelection.cases';
registerExportSelectionCases(it, expect, exportSelection, reactions);
