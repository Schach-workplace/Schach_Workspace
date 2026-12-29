// Production builds replace ./demo with this module (see vite.config.ts), so
// the demo dataset and its sign-in never ship to real workspaces. Every
// caller is guarded by the build-time demo mode, so these never run.
const unavailable = (): never => {
  throw new Error('Demo data is not part of this build.');
};
export const initialDemoSession = (): null => null;
export const currentDemoSession = unavailable;
export const canReadDemoTask = unavailable;
export const demoLogin = unavailable;
export const demoLogout = unavailable;
export const resetDemo = unavailable;
export const readDemoPeopleWorkflow = unavailable;
export const readDemoWorkspace = unavailable;
export const demoMutate = unavailable;
export const demoUpload = unavailable;
export const demoDownload = unavailable;
export const demoUploadExpenseReceipt = unavailable;
export const demoRemoveExpenseReceipt = unavailable;
export const demoDownloadExpenseReceipt = unavailable;
export const demoAttentionRead = unavailable;
export const demoAttentionDetail = unavailable;
export const demoAttentionPreferences = unavailable;

export const demoPassword = '';

export const demoEmails = {
  founder: '',
  ceo: '',
  head: '',
  member: '',
};
