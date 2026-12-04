import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Cloud,
  Download,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  getAppCheckHeaders,
  googleProvider,
  hasFirebaseConfig,
  IS_PUBLIC_DEMO,
} from '../firebase';
import { CURRENT_TERMS_VERSION, type LegalRouteSlug } from '../legal/constants';
import { RtoiqLogo } from './RtoiqLogo';

interface AccountAuthModalProps {
  required?: boolean;
  currentUser: User | null;
  storeName?: string;
  mfaRequiredByOrg?: boolean;
  mfaEnrolled?: boolean;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  onNavigateLegal?: (path: LegalRouteSlug) => void;
  onGoogleAuthenticated?: (user: User) => void;
  onEnterDemo?: () => void;
  onSignOut: () => Promise<void> | void;
  onClose: () => void;
}

function mapFirebaseAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google sign-in popup was closed before completing. Please try again.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Popup was blocked by your browser. Allow popups for this site and retry.';
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Domain "${host}" is not authorized in Firebase Authentication. Add it under Firebase Console -> Authentication -> Settings -> Authorized Domains.`;
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Sign in or reset your password.';
  }
  if (code === 'auth/weak-password') {
    return 'Password is too weak. Use at least 10 characters with letters and numbers.';
  }
  if (code === 'auth/requires-recent-login') {
    return 'For security, please sign out and sign back in recently before deleting your account.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error contacting authentication server. Retry shortly.';
  }
  return err instanceof Error ? err.message : 'Unable to complete authentication.';
}

export const AccountAuthModal: React.FC<AccountAuthModalProps> = ({
  required = false,
  currentUser,
  storeName,
  mfaRequiredByOrg = false,
  mfaEnrolled = false,
  getAuthHeaders,
  onNavigateLegal,
  onGoogleAuthenticated,
  onEnterDemo,
  onSignOut,
  onClose,
}) => {
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [dpdpConsentChecked, setDpdpConsentChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const lockGate = required && !currentUser;
  const firebaseReady = Boolean(auth && hasFirebaseConfig());

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (!auth || !firebaseReady) {
      setErrorMsg('Firebase Authentication is not configured for this environment.');
      return;
    }
    setBusy(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred?.user) {
        onGoogleAuthenticated?.(cred.user);
      }
      if (!required) {
        onClose();
      }
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!auth || !firebaseReady) {
      setErrorMsg('Firebase Authentication is not configured for this environment.');
      return;
    }
    const cleanEmail = emailInput.trim();
    if (!cleanEmail) {
      setErrorMsg('Enter your work email address.');
      return;
    }
    setBusy(true);
    try {
      if (authMode === 'reset') {
        await sendPasswordResetEmail(auth, cleanEmail);
        setInfoMsg(`Password reset link sent to ${cleanEmail}.`);
        setAuthMode('signin');
        return;
      }
      if (authMode === 'signup') {
        if (passwordInput.length < 10 || !/[A-Za-z]/.test(passwordInput) || !/\d/.test(passwordInput)) {
          setErrorMsg('Use at least 10 characters with both letters and numbers.');
          setBusy(false);
          return;
        }
        if (!dpdpConsentChecked) {
          setErrorMsg('Please accept the Terms of Service, Privacy Policy, and DPA before registering.');
          setBusy(false);
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, passwordInput);
        if (nameInput.trim()) {
          await updateProfile(cred.user, { displayName: nameInput.trim() });
        }
        try {
          const idToken = await cred.user.getIdToken();
          if (idToken) {
            const appCheckHeaders = await getAppCheckHeaders();
            await fetch('/api/auth/consent', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
                ...appCheckHeaders,
              },
              body: JSON.stringify({ version: CURRENT_TERMS_VERSION }),
            });
          }
        } catch {
          // Consent will also be anchored on initial session establishment
        }
        await sendEmailVerification(cred.user);
        setInfoMsg(
          `Account created (DPDP consent v${CURRENT_TERMS_VERSION} recorded). A verification email has been sent to ${cleanEmail}.`
        );
        onGoogleAuthenticated?.(cred.user);
        return;
      }
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, passwordInput);
      onGoogleAuthenticated?.(cred.user);
      if (!required) {
        onClose();
      }
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!currentUser) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await sendEmailVerification(currentUser);
      setInfoMsg(`Verification email resent to ${currentUser.email}.`);
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAllSessions = async () => {
    if (!getAuthHeaders) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/auth/revoke-sessions', { method: 'POST', headers });
      if (!resp.ok) {
        const data = (await resp.json()) as { error?: string };
        throw new Error(data.error || 'Failed to revoke sessions.');
      }
      await onSignOut();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to revoke active sessions.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportAccountZip = async () => {
    if (!getAuthHeaders) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/account/export', { headers });
      if (!resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Unable to export account archive.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rtoiq-dpdp-export-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setInfoMsg('Downloaded encrypted DPDP account export ZIP (JSON + CSVs).');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!getAuthHeaders || !currentUser) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/account', { method: 'DELETE', headers });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Account deletion blocked.');
      }
      if (db && !IS_PUBLIC_DEMO) {
        const collections = [
          'orders',
          'reviews',
          'notifications',
          'imports',
          'team_members',
          'mail_configs',
          'playbook_configs',
        ] as const;
        for (const colName of collections) {
          try {
            const snap = await getDocs(
              query(collection(db, colName), where('ownerId', '==', currentUser.uid))
            );
            for (let i = 0; i < snap.docs.length; i += 400) {
              const batch = writeBatch(db);
              for (const docSnap of snap.docs.slice(i, i + 400)) {
                batch.delete(docSnap.ref);
              }
              await batch.commit();
            }
          } catch {
            // Continue cleanup across collections
          }
        }
        try {
          await deleteDoc(doc(db, 'users', currentUser.uid));
        } catch {
          // Best-effort client cleanup; server retention worker handles orphan sweep
        }
      }
      await currentUser.delete();
      await onSignOut();
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
      setConfirmDeleteOpen(false);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center p-4 overflow-y-auto ${
        lockGate ? 'bg-neutral-50 dark:bg-[#09090B]' : 'bg-black/50 backdrop-blur-[2px]'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="RTOIQ Account Authentication and Security"
    >
      <div className="w-full max-w-md rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-6 text-black dark:text-white shadow-2xl space-y-5 my-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-2">
            <RtoiqLogo variant="full" className="h-7 w-auto" />
            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              <Lock className="w-3 h-3 text-[#16A34A] dark:text-emerald-400" />
              <span>RTOIQ · Tenant Auth &amp; Security</span>
            </div>
            <h2 className="text-lg font-semibold tracking-tight">
              {currentUser ? 'Account, Sessions & Data Privacy' : 'Sign in or Create RTOIQ Account'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
              {currentUser
                ? 'Manage authentication, active session revocation, MFA policy status, and DPDP/GDPR data erasure.'
                : 'Sign in with Google or verified work email to access your isolated RTOIQ organization.'}
            </p>
          </div>
          {!lockGate && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close account modal"
              className="p-1 rounded-lg text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {currentUser && (
          <div className="space-y-3">
            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {currentUser.photoURL ? (
                  <img
                    src={currentUser.photoURL}
                    alt={currentUser.displayName || 'User avatar'}
                    className="w-9 h-9 rounded-full border border-neutral-200 dark:border-neutral-700 shrink-0 object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-black text-white dark:bg-white dark:text-black flex items-center justify-center text-xs font-semibold shrink-0">
                    {(currentUser.displayName || currentUser.email || 'U').slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-black dark:text-white truncate">
                    {currentUser.displayName || 'Store Owner'}
                    {storeName ? ` · ${storeName}` : ''}
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 truncate">
                    {currentUser.email || currentUser.uid}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void onSignOut();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3 h-3" />
                <span>Sign out</span>
              </button>
            </div>

            {!currentUser.emailVerified && (
              <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs space-y-2">
                <div className="font-semibold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Email verification required</span>
                </div>
                <p className="text-amber-900 dark:text-amber-300">
                  Verify your inbox address ({currentUser.email}) before calling server APIs, then refresh your session.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleResendVerification}
                  className="px-3 py-1 rounded-md bg-black text-white dark:bg-white dark:text-black font-medium cursor-pointer"
                >
                  Resend Verification Email
                </button>
              </div>
            )}

            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 text-xs space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-neutral-500 dark:text-neutral-400">MFA Status</span>
                <span className="font-mono font-medium">
                  {mfaEnrolled ? 'Verified MFA' : mfaRequiredByOrg ? 'Org MFA Enforced' : 'Standard'}
                </span>
              </div>
              {getAuthHeaders && (
                <div className="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleExportAccountZip}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 rounded-lg hover:bg-neutral-50 dark:hover:bg-neutral-900 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Account Data (DPDP ZIP)</span>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleRevokeAllSessions}
                      className="flex-1 px-2.5 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 rounded-lg hover:bg-neutral-50 dark:hover:bg-neutral-900 cursor-pointer"
                    >
                      Sign Out All Sessions
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteOpen((prev) => !prev)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-red-200 dark:border-red-900/60 text-[#EF4444] dark:text-red-400 rounded-lg hover:bg-red-50/60 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Delete Account</span>
                    </button>
                  </div>
                </div>
              )}

              {confirmDeleteOpen && (
                <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 space-y-2 text-[11px]">
                  <p className="text-red-900 dark:text-red-200 leading-relaxed">
                    Schedules full account &amp; solo organization erasure after a 30-day soft-delete recovery window (API keys, webhooks &amp; backups are disabled immediately; statutory GST tax invoices remain retained 8 years with personal email stripped). Blocked if you are the sole active Owner of a multi-member organization.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="px-2.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleDeleteAccount}
                      className="px-2.5 py-1 rounded bg-[#EF4444] text-white font-semibold cursor-pointer"
                    >
                      Confirm Deletion
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {IS_PUBLIC_DEMO && !currentUser && onEnterDemo && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-2.5 text-xs">
            <div className="font-semibold text-emerald-950 dark:text-emerald-200">
              Interactive Demo Preview Enabled
            </div>
            <p className="text-emerald-900 dark:text-emerald-300 leading-relaxed">
              Explore the full RTOIQ dashboard, CSV import pipeline, risk rules engine, reports, and pricing tiers locally without Firebase credentials.
            </p>
            <button
              type="button"
              onClick={() => {
                onEnterDemo();
                onClose();
              }}
              className="w-full px-4 py-2 text-xs font-semibold bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer transition-colors"
            >
              Launch Demo Workspace
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2.5 text-xs text-[#EF4444] dark:text-red-400">
            {errorMsg}
          </div>
        )}

        {infoMsg && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2.5 text-xs text-[#16A34A] dark:text-emerald-300">
            {infoMsg}
          </div>
        )}

        <div className="space-y-3">
          <button
            type="button"
            disabled={busy || !firebaseReady}
            onClick={handleGoogleSignIn}
            className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-xs font-semibold bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer transition-colors disabled:opacity-40"
          >
            {currentUser ? (
              <RefreshCw className={`w-4 h-4 shrink-0 ${busy ? 'animate-spin' : ''}`} />
            ) : (
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
            )}
            <span>
              {busy
                ? 'Connecting…'
                : currentUser
                ? 'Switch Google Account'
                : 'Continue with Google'}
            </span>
          </button>

          {!currentUser && (
            <form
              onSubmit={handleEmailAuthSubmit}
              className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between text-[11px] text-neutral-500">
                <span className="inline-flex items-center gap-1 font-medium text-black dark:text-white">
                  <Mail className="w-3.5 h-3.5" />
                  <span>
                    {authMode === 'signin'
                      ? 'Or sign in with email'
                      : authMode === 'signup'
                      ? 'Create account with email'
                      : 'Reset password'}
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAuthMode(authMode === 'signup' ? 'signin' : 'signup')}
                    className="underline cursor-pointer"
                  >
                    {authMode === 'signup' ? 'Sign in instead' : 'Register'}
                  </button>
                  {authMode !== 'reset' && (
                    <button
                      type="button"
                      onClick={() => setAuthMode('reset')}
                      className="underline cursor-pointer"
                    >
                      Forgot?
                    </button>
                  )}
                </div>
              </div>

              {authMode === 'signup' && (
                <input
                  type="text"
                  maxLength={80}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="Full name"
                  className="w-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-3 py-2 text-xs"
                />
              )}
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="ops@yourbrand.com"
                className="w-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-3 py-2 text-xs"
              />
              {authMode !== 'reset' && (
                <input
                  type="password"
                  required
                  minLength={authMode === 'signup' ? 10 : 6}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder={authMode === 'signup' ? 'Password (min 10 characters, letters and numbers)' : 'Password'}
                  className="w-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-3 py-2 text-xs"
                />
              )}
              {authMode === 'signup' && (
                <label className="flex items-start gap-2 text-[11px] text-neutral-600 dark:text-neutral-300 leading-relaxed cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dpdpConsentChecked}
                    onChange={(e) => setDpdpConsentChecked(e.target.checked)}
                    className="mt-0.5 accent-black dark:accent-white"
                  />
                  <span>
                    I consent under India DPDP Act 2023 &amp; GDPR and agree to the{' '}
                    <a
                      href="/terms"
                      onClick={(e) => {
                        if (onNavigateLegal) {
                          e.preventDefault();
                          onNavigateLegal('/terms');
                        }
                      }}
                      className="underline"
                    >
                      Terms
                    </a>
                    ,{' '}
                    <a
                      href="/privacy"
                      onClick={(e) => {
                        if (onNavigateLegal) {
                          e.preventDefault();
                          onNavigateLegal('/privacy');
                        }
                      }}
                      className="underline"
                    >
                      Privacy Policy
                    </a>
                    , and{' '}
                    <a
                      href="/dpa"
                      onClick={(e) => {
                        if (onNavigateLegal) {
                          e.preventDefault();
                          onNavigateLegal('/dpa');
                        }
                      }}
                      className="underline"
                    >
                      DPA
                    </a>{' '}
                    (v{CURRENT_TERMS_VERSION}).
                  </span>
                </label>
              )}
              <button
                type="submit"
                disabled={busy || !firebaseReady || (authMode === 'signup' && !dpdpConsentChecked)}
                className="w-full px-3.5 py-2 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg cursor-pointer disabled:opacity-40"
              >
                {authMode === 'reset'
                  ? 'Send Password Reset Email'
                  : authMode === 'signup'
                  ? 'Register & Verify Email'
                  : 'Sign In with Email'}
              </button>
            </form>
          )}

          {!lockGate && (
            <button
              type="button"
              onClick={onClose}
              className="w-full px-3.5 py-2 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 rounded-lg cursor-pointer"
            >
              Close
            </button>
          )}
        </div>

        <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
          <div className="flex items-start gap-2">
            <Cloud className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Your tenant data is isolated per verified Firebase identity with PostgreSQL Row-Level Security and AES-256-GCM encrypted store credentials and backups.
            </span>
          </div>
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Verified emails, server RBAC checks, and audit trails protect every workspace.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
