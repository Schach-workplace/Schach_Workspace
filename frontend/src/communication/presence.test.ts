import { it, expect } from 'vitest';
import * as presence from '../../../shared/communication/presence';
import * as realtime from '../../../shared/communication/realtime';
import { registerPresenceCases } from '../../../shared/communication/presence.cases';
registerPresenceCases(it, expect, { presence, realtime });
