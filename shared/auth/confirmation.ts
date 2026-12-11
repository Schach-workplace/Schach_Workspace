export interface ConfirmationOptions {
  title: string;
  description: string;
  confirmLabel: string;
}

export const signOutConfirmation: ConfirmationOptions = {
  title: 'Sign out of Workspace?',
  description: 'You’ll need to sign in again to access this workspace on this device.',
  confirmLabel: 'Sign out',
};
