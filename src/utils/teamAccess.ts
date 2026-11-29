export type TeamRole = 'owner' | 'admin' | 'analyst' | 'viewer';
export type TeamMemberStatus = 'active' | 'invited' | 'revoked';

export interface TeamMemberRecord {
  memberId: string;
  ownerId: string;
  email: string;
  displayName: string;
  role: TeamRole;
  status: TeamMemberStatus;
  emailAlertsOptIn: boolean;
  addedAt: string;
}

export interface TenantInvitationItem {
  id: string;
  email: string;
  displayName: string;
  role: 'ADMIN' | 'ANALYST' | 'VIEWER';
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  expiresAt: string;
  createdAt: string;
}

export interface AlertMailConfig {
  emailAlertsEnabled: boolean;
  minSeverity: 'high' | 'medium' | 'all';
  recipients: string[];
}

export interface RolePermissions {
  role: TeamRole;
  label: string;
  canManageTeam: boolean;
  canEditRules: boolean;
  canPurgeData: boolean;
  canMutateOrders: boolean;
  canReviewCustomers: boolean;
  canExport: boolean;
}

export const DEFAULT_ALERT_MAIL_CONFIG: AlertMailConfig = {
  emailAlertsEnabled: true,
  minSeverity: 'high',
  recipients: [],
};

export function normalizeRoleLower(raw?: string | null): TeamRole {
  const lower = String(raw || '').trim().toLowerCase();
  if (lower === 'owner') return 'owner';
  if (lower === 'admin') return 'admin';
  if (lower === 'analyst') return 'analyst';
  if (lower === 'viewer') return 'viewer';
  return 'viewer';
}

export function getRolePermissions(role: TeamRole): RolePermissions {
  switch (role) {
    case 'owner':
      return {
        role: 'owner',
        label: 'Owner',
        canManageTeam: true,
        canEditRules: true,
        canPurgeData: true,
        canMutateOrders: true,
        canReviewCustomers: true,
        canExport: true,
      };
    case 'admin':
      return {
        role: 'admin',
        label: 'Admin',
        canManageTeam: true,
        canEditRules: true,
        canPurgeData: false,
        canMutateOrders: true,
        canReviewCustomers: true,
        canExport: true,
      };
    case 'analyst':
      return {
        role: 'analyst',
        label: 'Risk Analyst',
        canManageTeam: false,
        canEditRules: false,
        canPurgeData: false,
        canMutateOrders: true,
        canReviewCustomers: true,
        canExport: true,
      };
    case 'viewer':
      return {
        role: 'viewer',
        label: 'Viewer (Read-Only)',
        canManageTeam: false,
        canEditRules: false,
        canPurgeData: false,
        canMutateOrders: false,
        canReviewCustomers: false,
        canExport: true,
      };
  }
}

export function resolveOperatorRole(params: {
  serverRole?: string | null;
  members: TeamMemberRecord[];
  signedInEmail?: string | null;
  displayName?: string | null;
  ownerEmail?: string | null;
}): { role: TeamRole; operatorName: string; operatorEmail: string } {
  const { serverRole, members, signedInEmail, displayName, ownerEmail } = params;

  if (serverRole) {
    const normalized = normalizeRoleLower(serverRole);
    return {
      role: normalized,
      operatorName:
        displayName ||
        (normalized === 'owner' ? 'Workspace Owner' : signedInEmail?.split('@')[0] || 'Operator'),
      operatorEmail: String(signedInEmail || ownerEmail || ''),
    };
  }

  if (signedInEmail) {
    const cleanSignedIn = signedInEmail.trim().toLowerCase();
    const matched = members.find(
      (m) => m.email.toLowerCase() === cleanSignedIn && m.status !== 'revoked'
    );
    if (matched) {
      return {
        role: matched.role,
        operatorName: matched.displayName,
        operatorEmail: matched.email,
      };
    }
    return {
      role: 'owner',
      operatorName: displayName || 'Workspace Owner',
      operatorEmail: cleanSignedIn,
    };
  }

  return {
    role: 'viewer',
    operatorName: 'Unauthenticated',
    operatorEmail: '',
  };
}

function teamStoragePrefix(ownerId: string, storeName = 'UrbanLoom D2C'): string {
  const cleanOwner = String(ownerId || 'demo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanStore = String(storeName || 'UrbanLoom D2C')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  return `rs_ws_${cleanOwner}_${cleanStore}`;
}

// Volatile memory cache only — team emails & recipients are never persisted to browser localStorage
const memoryTeamStore = new Map<string, string>();

export function loadWorkspaceTeam(ownerId: string, storeName: string): TeamMemberRecord[] {
  try {
    const raw = memoryTeamStore.get(`${teamStoragePrefix(ownerId, storeName)}_team`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TeamMemberRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveWorkspaceTeam(
  ownerId: string,
  storeName: string,
  members: TeamMemberRecord[]
): void {
  memoryTeamStore.set(`${teamStoragePrefix(ownerId, storeName)}_team`, JSON.stringify(members));
}

export function loadAlertMailConfig(ownerId: string, storeName: string): AlertMailConfig {
  try {
    const raw = memoryTeamStore.get(`${teamStoragePrefix(ownerId, storeName)}_mail`);
    if (!raw) return DEFAULT_ALERT_MAIL_CONFIG;
    const parsed = JSON.parse(raw) as Partial<AlertMailConfig>;
    return {
      emailAlertsEnabled: parsed.emailAlertsEnabled ?? true,
      minSeverity:
        parsed.minSeverity === 'all' || parsed.minSeverity === 'medium'
          ? parsed.minSeverity
          : 'high',
      recipients: Array.isArray(parsed.recipients)
        ? parsed.recipients.filter((e) => typeof e === 'string' && e.includes('@'))
        : [],
    };
  } catch {
    return DEFAULT_ALERT_MAIL_CONFIG;
  }
}

export function saveAlertMailConfig(
  ownerId: string,
  storeName: string,
  config: AlertMailConfig
): void {
  memoryTeamStore.set(`${teamStoragePrefix(ownerId, storeName)}_mail`, JSON.stringify(config));
}
