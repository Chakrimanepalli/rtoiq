/**
 * Upload access rules.
 *
 * Only a signed-in account may bring its own order data into the app
 * (CSV upload, drag-and-drop, pasted rows, single orders). This holds even
 * when VITE_PUBLIC_DEMO=true: demo mode only changes where data is stored,
 * never who may upload it. Anonymous visitors can still explore the built-in
 * sample datasets, which contain no user data.
 */
export interface UploadActor {
  uid: string;
}

export function canUploadOwnData(user: UploadActor | null | undefined): boolean {
  return Boolean(user && typeof user.uid === 'string' && user.uid.trim().length > 0);
}

/**
 * A pending import can be confirmed by a signed-in account, or by anyone when
 * it is one of the app's own built-in demo files (no user data involved).
 */
export function canConfirmImport(
  user: UploadActor | null | undefined,
  isBuiltInDemo: boolean
): boolean {
  return isBuiltInDemo || canUploadOwnData(user);
}

export const SIGN_IN_TO_UPLOAD_MESSAGE =
  'Please sign in to upload or add your own orders. The sample data stays available without an account.';
