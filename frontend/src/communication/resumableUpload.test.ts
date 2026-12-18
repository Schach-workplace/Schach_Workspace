// @vitest-environment happy-dom
import { it, expect } from 'vitest';
import { registerResumableUploadCases } from '../../../shared/communication/resumableUpload.cases';

// T047.03: resumable upload queue (shared with mobile).
registerResumableUploadCases(it, expect);
