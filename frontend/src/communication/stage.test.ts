import { expect, it } from 'vitest';
import * as implementation from '../../../shared/communication/stage';
import { registerStageCases } from '../../../shared/communication/stage.cases';
registerStageCases(it, expect, implementation);
