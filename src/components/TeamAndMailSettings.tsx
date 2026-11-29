import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Mail,
  Plus,
  Send,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  AlertMailConfig,
  RolePermissions,
  TeamMemberRecord,
  TeamRole,
  TenantInvitationItem,
} from '../utils/teamAccess';

export interface EmailDeliveryLogItem {
  deliveryId: string;
  sentAt: string;
  recipients: string[];
  subject: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  provider: 'smtp' | 'resend' | 'none';
  delivered: boolean;
  statusNote: string;
  messageId?: string;
}

export interface EmailTransportStatus {
  configured: boolean;
  provider: 'smtp' | 'resend' | 'none';
  fromEmail: string;
  smtpHost: string;
  recentDeliveries: EmailDeliveryLogItem[];
}

interface TeamAndMailSettingsProps {
  storeName: string;
  ownerEmail: string;
  members: TeamMemberRecord[];
  currentRole: TeamRole;
  currentOperatorName: string;
  permissions: RolePermissions;
  mailConfig: AlertMailConfig;
  onAddMember?: (input: {
    displayName: string;
    email: string;
    role: Exclude<TeamRole, 'owner'>;
    emailAlertsOptIn: boolean;
  }) => Promise<void>;
  onUpdateMember: (
    memberId: string,
    patch: Partial<Pick<TeamMemberRecord, 'role' | 'status' | 'emailAlertsOptIn'>>
  ) => Promise<void>;
  onRemoveMember: (memberId: string) => Promise<void>;
  onTenantJoined?: (tenantId: string) => Promise<void> | void;
  onRefreshTeam?: () => Promise<void> | void;
  onSaveMailConfig: (nextConfig: AlertMailConfig) => Promise<void>;
  onSendTestEmail: () => Promise<EmailDeliveryLogItem | null>;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  mailStatusRefreshKey: number;
}

export const TeamAndMailSettings: React.FC<TeamAndMailSettingsProps> = ({
  storeName,
  ownerEmail,
  members,
  currentRole,
  currentOperatorName,
  permissions,
  mailConfig,
  onAddMember,
  onUpdateMember,
  onRemoveMember,
  onTenantJoined,
  onRefreshTeam,
  onSaveMailConfig,
  onSendTestEmail,
  getAuthHeaders,
  mailStatusRefreshKey,
}) => {
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<Exclude<TeamRole, 'owner'>>('analyst');
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamSuccess, setTeamSuccess] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [invitations, setInvitations] = useState<TenantInvitationItem[]>([]);
  const [acceptTokenInput, setAcceptTokenInput] = useState('');

  const [newRecipient, setNewRecipient] = useState('');
  const [mailFeedback, setMailFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [transportStatus, setTransportStatus] = useState<EmailTransportStatus | null>(null);

  const loadTransportStatus = useCallback(async () => {
    try {
      const headers: Record<string, string> = getAuthHeaders ? await getAuthHeaders() : {};
      // Requires a signed-in account; skip for visitors instead of logging a 401.
      if (!headers.Authorization) return;
      const res = await fetch('/api/alerts/email/status', { headers });
      if (res.ok) {
        const data = (await res.json()) as EmailTransportStatus;
        setTransportStatus(data);
      }
    } catch {
      // Static mode
    }
  }, [getAuthHeaders]);

  const loadInvitations = useCallback(async () => {
    if (!getAuthHeaders || !permissions.canManageTeam) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/team/invitations', { headers });
      if (res.ok) {
        const data = (await res.json()) as { invitations?: TenantInvitationItem[] };
        if (Array.isArray(data.invitations)) {
          setInvitations(data.invitations);
        }
      }
    } catch {
      // Ignore offline
    }
  }, [getAuthHeaders, permissions.canManageTeam]);

  useEffect(() => {
    void loadTransportStatus();
    void loadInvitations();
  }, [mailStatusRefreshKey, loadTransportStatus, loadInvitations]);

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamError(null);
    setTeamSuccess(null);
    setIssuedToken(null);
    const cleanName = memberName.trim();
    const cleanEmail = memberEmail.trim().toLowerCase();
    if (!cleanName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setTeamError('Enter a valid member name and email address.');
      return;
    }
    if (members.some((m) => m.email.toLowerCase() === cleanEmail && m.status === 'active')) {
      setTeamError('This email is already an active member of the organization.');
      return;
    }

    if (getAuthHeaders) {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/team/invitations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            email: cleanEmail,
            displayName: cleanName,
            role: memberRole.toUpperCase(),
          }),
        });
        const data = (await res.json()) as {
          error?: string;
          inviteToken?: string;
        };
        if (!res.ok) {
          setTeamError(data.error || 'Failed to create invitation.');
          return;
        }
        setIssuedToken(data.inviteToken || null);
        setTeamSuccess(
          `Invitation created for ${cleanEmail} (${memberRole.toUpperCase()}). Share the single-use invite token securely.`
        );
        setMemberName('');
        setMemberEmail('');
        setMemberRole('analyst');
        await loadInvitations();
        await onRefreshTeam?.();
        return;
      } catch (err) {
        setTeamError(err instanceof Error ? err.message : 'Invitation request failed.');
        return;
      }
    }

    await onAddMember?.({
      displayName: cleanName,
      email: cleanEmail,
      role: memberRole,
      emailAlertsOptIn: true,
    });
    setMemberName('');
    setMemberEmail('');
  };

  const handleRevokeInvitation = async (inviteId: string) => {
    if (!getAuthHeaders) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/team/invitations/${encodeURIComponent(inviteId)}`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok) {
        await loadInvitations();
      }
    } catch {
      // Ignore
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamError(null);
    setTeamSuccess(null);
    const token = acceptTokenInput.trim();
    if (token.length < 16 || !getAuthHeaders) {
      setTeamError('Enter a valid invitation token.');
      return;
    }
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/team/invitations/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json()) as {
        error?: string;
        tenant?: { id: string; name: string };
      };
      if (!res.ok || !data.tenant) {
        setTeamError(data.error || 'Could not accept invitation token.');
        return;
      }
      setAcceptTokenInput('');
      setTeamSuccess(`Joined organization "${data.tenant.name}".`);
      await onTenantJoined?.(data.tenant.id);
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Unable to accept invitation.');
    }
  };

  const handleCopyInviteToken = async () => {
    if (!issuedToken) return;
    try {
      await navigator.clipboard.writeText(issuedToken);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      // Fallback displayed in UI
    }
  };

  const handleAddRecipient = async () => {
    setMailFeedback(null);
    const clean = newRecipient.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setMailFeedback({ kind: 'err', text: 'Enter a valid email address.' });
      return;
    }
    if (mailConfig.recipients.includes(clean)) {
      setMailFeedback({ kind: 'err', text: 'Email is already in the alert recipient list.' });
      return;
    }
    const nextRecipients = [...mailConfig.recipients, clean].slice(0, 20);
    await onSaveMailConfig({ ...mailConfig, recipients: nextRecipients });
    setNewRecipient('');
  };

  const handleSyncFromTeam = async () => {
    setMailFeedback(null);
    const teamEmails = members
      .filter((m) => m.status !== 'revoked' && m.emailAlertsOptIn)
      .map((m) => m.email.toLowerCase());
    const merged = Array.from(
      new Set([
        ...mailConfig.recipients,
        ...(ownerEmail && ownerEmail.includes('@') ? [ownerEmail.toLowerCase()] : []),
        ...teamEmails,
      ])
    ).slice(0, 20);
    await onSaveMailConfig({ ...mailConfig, recipients: merged });
    setMailFeedback({
      kind: 'ok',
      text: `Synced ${merged.length} alert recipient(s) from organization members.`,
    });
  };

  const handleTriggerTestEmail = async () => {
    setMailFeedback(null);
    if (mailConfig.recipients.length === 0) {
      setMailFeedback({
        kind: 'err',
        text: 'Add at least one recipient email address before sending a test alert.',
      });
      return;
    }
    setIsSendingTest(true);
    try {
      const result = await onSendTestEmail();
      await loadTransportStatus();
      if (!result) {
        setMailFeedback({
          kind: 'err',
          text: 'Could not dispatch test email via /api/alerts/email.',
        });
      } else if (result.delivered) {
        setMailFeedback({
          kind: 'ok',
          text: `${result.statusNote}`,
        });
      } else {
        setMailFeedback({
          kind: 'err',
          text: result.statusNote,
        });
      }
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleClearEmailLog = async () => {
    try {
      const headers = getAuthHeaders ? await getAuthHeaders() : {};
      await fetch('/api/alerts/email/log', { method: 'DELETE', headers });
      await loadTransportStatus();
    } catch {
      // Ignore
    }
  };

  const pendingInvites = invitations.filter((i) => i.status === 'PENDING');

  return (
    <section className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
      {/* Left: Multi-User Organization Team & Server-Enforced RBAC */}
      <div className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-black dark:text-white" />
              <h3 className="text-sm font-semibold text-black dark:text-white">
                Organization Team &amp; RBAC ({members.length || 1})
              </h3>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Server-enforced permissions for {storeName} across Owner, Admin, Analyst, and Viewer roles.
            </p>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
              Verified Role
            </div>
            <div className="text-xs font-semibold text-black dark:text-white inline-flex items-center gap-1">
              <Shield className="w-3.5 h-3.5 text-[#16A34A] dark:text-emerald-400" />
              <span>
                {currentOperatorName} ({permissions.label})
              </span>
            </div>
          </div>
        </div>

        {/* Invite Member Form */}
        {permissions.canManageTeam ? (
          <form onSubmit={handleInviteSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                maxLength={80}
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                placeholder="Teammate name"
                className="border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-2.5 py-1.5 text-xs text-black dark:text-white"
              />
              <input
                type="email"
                maxLength={200}
                value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)}
                placeholder="teammate@store.com"
                className="border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-2.5 py-1.5 text-xs text-black dark:text-white"
              />
              <select
                aria-label="Member role"
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value as Exclude<TeamRole, 'owner'>)}
                className="border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-2.5 py-1.5 text-xs text-black dark:text-white cursor-pointer"
              >
                <option value="admin">Admin (Team + Rules)</option>
                <option value="analyst">Risk Analyst (Import + Review)</option>
                <option value="viewer">Viewer (Read-Only + Export)</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Creates an expiring single-use invite token tied to this email.
              </span>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Create Invite</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="text-xs text-neutral-500 dark:text-neutral-400 border border-neutral-200 dark:border-neutral-800 rounded-lg px-3 py-2">
            Signed in as{' '}
            <span className="font-semibold text-black dark:text-white">{permissions.label}</span>.
            Only Organization Owners or Admins can invite or edit team members.
          </div>
        )}

        {teamError && (
          <div className="text-xs text-[#EF4444] dark:text-red-400">{teamError}</div>
        )}

        {teamSuccess && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2 text-xs text-emerald-900 dark:text-emerald-200">
            <div>{teamSuccess}</div>
            {issuedToken && (
              <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#111113] border border-emerald-300 dark:border-emerald-800 rounded px-2.5 py-1.5 font-mono text-[11px]">
                <span className="truncate">{issuedToken}</span>
                <button
                  type="button"
                  onClick={handleCopyInviteToken}
                  className="inline-flex items-center gap-1 font-medium text-black dark:text-white shrink-0 cursor-pointer"
                >
                  {copiedInvite ? <Check className="w-3 h-3 text-[#16A34A]" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedInvite ? 'Copied' : 'Copy Token'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Team Directory List */}
        <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg divide-y divide-neutral-200 dark:divide-neutral-800 max-h-56 overflow-y-auto">
          {members.length === 0 ? (
            <div className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs bg-neutral-50/60 dark:bg-[#09090B]/40">
              <div className="min-w-0">
                <div className="font-medium text-black dark:text-white truncate">
                  {currentOperatorName}
                </div>
                <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 truncate">
                  {ownerEmail}
                </div>
              </div>
              <span className="text-[11px] font-mono font-semibold text-black dark:text-white shrink-0">
                {currentRole.toUpperCase()}
              </span>
            </div>
          ) : (
            members.map((m) => (
              <div
                key={m.memberId}
                className={`px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                  m.status === 'revoked' ? 'opacity-55' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium text-black dark:text-white truncate">
                    {m.displayName}
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 truncate">
                    {m.email} · {m.status}
                  </div>
                </div>

                {m.role === 'owner' ? (
                  <span className="text-[11px] font-mono font-semibold text-black dark:text-white shrink-0">
                    OWNER
                  </span>
                ) : (
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label={`Role for ${m.displayName}`}
                      disabled={!permissions.canManageTeam}
                      value={m.role}
                      onChange={(e) =>
                        onUpdateMember(m.memberId, {
                          role: e.target.value as Exclude<TeamRole, 'owner'>,
                        })
                      }
                      className="border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded px-2 py-1 text-[11px] font-mono text-black dark:text-white disabled:opacity-50"
                    >
                      <option value="admin">admin</option>
                      <option value="analyst">analyst</option>
                      <option value="viewer">viewer</option>
                    </select>

                    <button
                      type="button"
                      disabled={!permissions.canManageTeam}
                      onClick={() =>
                        onUpdateMember(m.memberId, {
                          status: m.status === 'revoked' ? 'active' : 'revoked',
                        })
                      }
                      className="px-2 py-1 text-[11px] border border-neutral-200 dark:border-neutral-800 rounded text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white disabled:opacity-40 cursor-pointer"
                    >
                      {m.status === 'revoked' ? 'Restore' : 'Suspend'}
                    </button>

                    {permissions.canManageTeam && (
                      <button
                        type="button"
                        onClick={() => onRemoveMember(m.memberId)}
                        aria-label={`Remove ${m.displayName}`}
                        className="text-neutral-400 hover:text-[#EF4444] p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Pending Invitations */}
        {pendingInvites.length > 0 && (
          <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
            <div className="px-3 py-1.5 bg-neutral-50 dark:bg-neutral-900 text-[11px] font-semibold">
              Pending Invitations ({pendingInvites.length})
            </div>
            {pendingInvites.map((inv) => (
              <div key={inv.id} className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono truncate">{inv.email}</div>
                  <div className="text-[11px] text-neutral-500">
                    {inv.role} · expires {inv.expiresAt.slice(0, 10)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRevokeInvitation(inv.id)}
                  className="text-[11px] text-neutral-500 hover:text-[#EF4444] cursor-pointer shrink-0"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Accept Organization Invite */}
        {getAuthHeaders && (
          <form onSubmit={handleAcceptInvite} className="flex items-center gap-2 pt-1">
            <div className="relative flex-1">
              <KeyRound className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={acceptTokenInput}
                onChange={(e) => setAcceptTokenInput(e.target.value)}
                placeholder="Paste invitation token to join another organization"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg text-black dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 rounded-lg cursor-pointer whitespace-nowrap"
            >
              Join Org
            </button>
          </form>
        )}
      </div>

      {/* Right: Alerts & Notifications Send to Mail */}
      <div className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-black dark:text-white" />
              <h3 className="text-sm font-semibold text-black dark:text-white">
                Send Alerts &amp; Notifications to Mail
              </h3>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Dispatch high-risk buyer alerts, RTO surges, and NDR webhook notices via server SMTP or Resend.
            </p>
          </div>
          <span
            className={`text-[11px] font-mono shrink-0 ${
              transportStatus?.configured
                ? 'text-[#16A34A] dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {transportStatus?.configured
              ? `${transportStatus.provider.toUpperCase()} Ready`
              : 'Needs .env Mail Config'}
          </span>
        </div>

        <div className="bg-neutral-50 dark:bg-[#09090B] border border-neutral-200 dark:border-neutral-800 rounded-lg px-3 py-2 text-[11px] text-neutral-600 dark:text-neutral-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            {transportStatus?.configured
              ? `Sending from ${transportStatus.fromEmail}${transportStatus.smtpHost ? ` via ${transportStatus.smtpHost}` : ''}`
              : 'Configure RESEND_API_KEY or SMTP_HOST / SMTP_USER / SMTP_PASS in server .env to send live emails.'}
          </span>
          <button
            type="button"
            disabled={isSendingTest}
            onClick={handleTriggerTestEmail}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-md cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3 h-3" />
            <span>{isSendingTest ? 'Sending...' : 'Send Test Email'}</span>
          </button>
        </div>

        {mailFeedback && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs ${
              mailFeedback.kind === 'ok'
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 text-[#16A34A] dark:text-emerald-300'
                : 'border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
            }`}
          >
            {mailFeedback.text}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <label className="flex items-center gap-2 text-black dark:text-neutral-200 cursor-pointer">
            <input
              type="checkbox"
              disabled={!permissions.canEditRules}
              checked={mailConfig.emailAlertsEnabled}
              onChange={(e) =>
                onSaveMailConfig({
                  ...mailConfig,
                  emailAlertsEnabled: e.target.checked,
                })
              }
              className="accent-black dark:accent-white"
            />
            <span>Auto-email team when alerts trigger</span>
          </label>

          <select
            aria-label="Minimum email alert severity"
            disabled={!permissions.canEditRules}
            value={mailConfig.minSeverity}
            onChange={(e) =>
              onSaveMailConfig({
                ...mailConfig,
                minSeverity: e.target.value as AlertMailConfig['minSeverity'],
              })
            }
            className="border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-md px-2.5 py-1 text-xs text-black dark:text-white disabled:opacity-50"
          >
            <option value="high">High Severity Only</option>
            <option value="medium">Medium &amp; High Severity</option>
            <option value="all">All Alerts &amp; Imports</option>
          </select>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-black dark:text-white">
              Alert Mail Recipients ({mailConfig.recipients.length}/20)
            </span>
            {permissions.canEditRules && (
              <button
                type="button"
                onClick={handleSyncFromTeam}
                className="text-[11px] text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white underline cursor-pointer"
              >
                Sync from Active Team Members
              </button>
            )}
          </div>

          {permissions.canEditRules && (
            <div className="flex items-center gap-2">
              <input
                type="email"
                value={newRecipient}
                onChange={(e) => setNewRecipient(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddRecipient();
                  }
                }}
                placeholder="ops-alerts@yourstore.com"
                className="flex-1 border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-2.5 py-1.5 text-xs text-black dark:text-white"
              />
              <button
                type="button"
                onClick={handleAddRecipient}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {mailConfig.recipients.length === 0 ? (
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                No email recipients configured yet.
              </span>
            ) : (
              mailConfig.recipients.map((email) => (
                <div
                  key={email}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-black dark:text-white rounded-md"
                >
                  <span>{email}</span>
                  {permissions.canEditRules && (
                    <button
                      type="button"
                      onClick={() =>
                        onSaveMailConfig({
                          ...mailConfig,
                          recipients: mailConfig.recipients.filter((r) => r !== email),
                        })
                      }
                      aria-label={`Remove recipient ${email}`}
                      className="text-neutral-400 hover:text-[#EF4444] cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-black dark:text-white">
              Mail Dispatch Log ({transportStatus?.recentDeliveries.length || 0})
            </span>
            {transportStatus && transportStatus.recentDeliveries.length > 0 && permissions.canManageTeam && (
              <button
                type="button"
                onClick={handleClearEmailLog}
                className="text-[11px] text-neutral-500 hover:text-[#EF4444] cursor-pointer"
              >
                Clear Log
              </button>
            )}
          </div>
          <div className="border border-neutral-200 dark:border-neutral-800 rounded-lg divide-y divide-neutral-200 dark:divide-neutral-800 max-h-40 overflow-y-auto">
            {!transportStatus || transportStatus.recentDeliveries.length === 0 ? (
              <div className="py-5 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No emails dispatched yet.
              </div>
            ) : (
              transportStatus.recentDeliveries.map((d) => (
                <div
                  key={d.deliveryId}
                  className="px-3 py-2 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium text-black dark:text-white truncate">
                      {d.subject}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                      To: {d.recipients.join(', ')} · {d.statusNote}
                    </div>
                  </div>
                  <span
                    className={`font-mono text-[11px] shrink-0 ${
                      d.delivered
                        ? 'text-[#16A34A] dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {d.delivered ? 'SENT' : 'LOGGED'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
