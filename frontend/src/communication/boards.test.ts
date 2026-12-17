import { it, expect } from 'vitest';
import * as boards from '../../../shared/communication/boards';
import * as files from '../../../shared/communication/channelFiles';
import { registerBoardCases } from '../../../shared/communication/boards.cases';
registerBoardCases(it, expect, boards, files);
