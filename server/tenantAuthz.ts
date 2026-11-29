import type { NextFunction, Response } from 'express';
import { authenticateBearerToken, requireAppCheckIfEnabled, type AuthenticatedRequest } from './auth.ts';
import { sha256Hex } from './crypto.ts';
import { getServerConfig } from './env.ts';
import { logStructured } from './logger.ts';
import type { SaasPlanLimits } from './plansCatalog.ts';
import { getDataStore } from './store.ts';
import type { MembershipStatus, TenantMemberRecord, TenantRole } from './types.ts';

const ROLE_RANK: Record<TenantRole, number> = {
  VIEWER: 1,
  ANALYST: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function hasMinimumRole(role: TenantRole, allowed: TenantRole[]): boolean {
  if (allowed.includes(role)) return true;
  const maxAllowed = Math.min(...allowed.map((r) => ROLE_RANK[r] ?? 99));
  return (ROLE_RANK[role] ?? 0) >= maxAllowed;
}

export async function resolveTenantContext(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.', requestId: req.requestId });
    return;
  }

  const store = getDataStore();
  const user = req.authUser.user;

  const requestedTenantId = String(
    req.header('X-Tenant-Id') || req.query.tenantId || ''
  ).trim();
  const requestedWorkspaceId = String(
    req.header('X-Workspace-Id') || req.query.workspaceId || ''
  ).trim();

  let membership: Awaited<ReturnType<typeof store.getTenantMembership>> = null;

  if (requestedTenantId) {
    membership = await store.getTenantMembership(requestedTenantId, user.id);
    if (!membership) {
      logStructured('warn', 'tenant.access_denied', {
        requestId: req.requestId,
        userId: user.id,
        requestedTenantId,
      });
      res.status(403).json({
        error: 'You do not have active membership in the requested organization.',
        code: 'TENANT_ACCESS_DENIED',
        requestId: req.requestId,
      });
      return;
    }
  } else {
    const userTenants = await store.listUserTenants(user.id);
    const preferred =
      userTenants.find((t) => t.tenant.id === user.activeTenantId) || userTenants[0];
    if (preferred) {
      membership = await store.getTenantMembership(preferred.tenant.id, user.id);
    }
    if (!membership) {
      const provisioned = await store.upsertUserFromAuth({
        firebaseUid: user.firebaseUid,
        email: user.email,
        emailVerified: user.emailVerified,
        displayName: user.displayName,
        mfaEnrolled: user.mfaEnrolled,
      });
      membership = await store.getTenantMembership(provisioned.tenant.id, user.id);
    }
  }

  if (!membership) {
    res.status(403).json({
      error: 'Unable to resolve active organization membership.',
      requestId: req.requestId,
    });
    return;
  }

  if (membership.tenant.requireMfa && !req.authUser.token.mfaVerified) {
    res.status(403).json({
      error:
        'This organization enforces Multi-Factor Authentication (MFA). Complete second-factor verification to continue.',
      code: 'MFA_REQUIRED',
      requestId: req.requestId,
    });
    return;
  }

  let workspace = requestedWorkspaceId
    ? await store.getWorkspace(membership.tenant.id, requestedWorkspaceId)
    : null;

  if (requestedWorkspaceId && !workspace) {
    res.status(404).json({
      error: 'Requested workspace does not exist within this organization.',
      code: 'WORKSPACE_NOT_FOUND',
      requestId: req.requestId,
    });
    return;
  }

  if (!workspace) {
    const list = await store.listWorkspaces(membership.tenant.id);
    workspace =
      list[0] ||
      (await store.createWorkspace(membership.tenant.id, {
        name: membership.tenant.name,
        currencyCode: membership.tenant.defaultCurrency,
      }));
  }

  const { subscription, entitlements } = await store.getSubscriptionAndEntitlements(
    membership.tenant.id
  );

  req.tenantCtx = {
    tenant: membership.tenant,
    member: membership.member,
    workspace,
    subscription,
    entitlements,
  };

  next();
}

export function requireRole(...allowedRoles: TenantRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.tenantCtx) {
      res.status(403).json({ error: 'Tenant context required.', requestId: req.requestId });
      return;
    }
    if (!allowedRoles.includes(req.tenantCtx.member.role)) {
      logStructured('warn', 'rbac.denied', {
        requestId: req.requestId,
        tenantId: req.tenantCtx.tenant.id,
        role: req.tenantCtx.member.role,
        required: allowedRoles,
        path: req.path,
      });
      res.status(403).json({
        error: `Forbidden: requires ${allowedRoles.join(' or ')} role.`,
        code: 'ROLE_FORBIDDEN',
        requestId: req.requestId,
      });
      return;
    }
    next();
  };
}

export function requireEntitlement(feature: keyof SaasPlanLimits) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const ent = req.tenantCtx?.entitlements || req.apiKeyCtx?.entitlements;
    if (!ent) {
      res.status(403).json({ error: 'Entitlement context missing.', requestId: req.requestId });
      return;
    }
    if (getServerConfig().openAccessMode) {
      next();
      return;
    }
    const allowed = Boolean(ent.limits[feature]);
    if (!allowed) {
      const recommendedPlan =
        feature === 'checkoutRiskApi' || feature === 'automatedPlaybooks' ? 'BUSINESS' : 'PRO';
      res.status(402).json({
        error: `Your current ${ent.planId} plan does not include ${String(feature)}. Upgrade your subscription to enable this feature.`,
        code: 'PLAN_UPGRADE_REQUIRED',
        feature,
        currentPlan: ent.planId,
        recommendedPlan,
        upgradeHint: `Upgrade to ${recommendedPlan} or higher in Billing Settings to unlock ${String(feature)}.`,
        requestId: req.requestId,
      });
      return;
    }
    next();
  };
}

export type QuotaMetricName =
  | 'ordersIngested'
  | 'riskChecksExecuted'
  | 'webhooksProcessed'
  | 'emailsSent'
  | 'backupsCreated';

export async function consumeQuotaOrReject(
  res: Response,
  tenantId: string,
  metric: QuotaMetricName,
  delta: number,
  limit: number | null,
  requestId?: string
): Promise<boolean> {
  const store = getDataStore();
  const check = await store.consumeQuotaAtomic(tenantId, metric, delta, limit);
  if (!check.allowed) {
    res.status(429).json({
      error: `Monthly ${metric} quota reached (${check.currentUsage}/${check.limitValue}). Upgrade your plan to continue.`,
      code: 'QUOTA_EXCEEDED',
      metric,
      currentUsage: check.currentUsage,
      limit: check.limitValue,
      upgradeHint:
        'Open Plans & Billing to upgrade to Pro, Business, or Enterprise for higher monthly quotas.',
      requestId,
    });
    return false;
  }
  return true;
}

/**
 * Auth middleware specifically for the Pre-Dispatch Checkout Risk API (/api/risk/check):
 * accepts either a scoped tenant API key (X-Tenant-Api-Key / X-Api-Key) OR a Firebase Bearer JWT.
 */
export async function resolveCheckoutRiskAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const apiKeyRaw = String(
    req.header('X-Tenant-Api-Key') || req.header('X-Api-Key') || ''
  ).trim();

  if (apiKeyRaw) {
    const store = getDataStore();
    const hit = await store.findActiveApiKeyByHash(sha256Hex(apiKeyRaw));
    if (!hit) {
      res.status(401).json({
        error: 'Invalid or revoked tenant API key.',
        code: 'INVALID_API_KEY',
        requestId: req.requestId,
      });
      return;
    }
    if (!hit.apiKey.scopes.includes('risk:check')) {
      res.status(403).json({
        error: 'API key lacks risk:check scope.',
        code: 'API_KEY_SCOPE_FORBIDDEN',
        requestId: req.requestId,
      });
      return;
    }
    const { entitlements } = await store.getSubscriptionAndEntitlements(hit.tenant.id);
    req.apiKeyCtx = {
      keyId: hit.apiKey.id,
      tenant: hit.tenant,
      workspace: hit.workspace,
      entitlements,
    };
    next();
    return;
  }

  const authHeader = req.header('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({
      error: 'Provide either X-Tenant-Api-Key or Authorization: Bearer <Firebase JWT>.',
      code: 'AUTH_REQUIRED',
      requestId: req.requestId,
    });
    return;
  }

  let appCheckPassed = false;
  await requireAppCheckIfEnabled(req, res, () => {
    appCheckPassed = true;
  });
  if (!appCheckPassed) {
    return;
  }

  const authRes = await authenticateBearerToken(match[1]);
  if (authRes.status !== 200) {
    res.status(authRes.status).json({
      error: authRes.error,
      code: authRes.code,
      requestId: req.requestId,
    });
    return;
  }
  req.authUser = authRes.auth;
  await resolveTenantContext(req, res, () => {
    if (!req.tenantCtx) return;
    if (!['OWNER', 'ADMIN', 'ANALYST'].includes(req.tenantCtx.member.role)) {
      res.status(403).json({
        error: 'Checkout Risk API requires OWNER, ADMIN, or ANALYST role.',
        code: 'ROLE_FORBIDDEN',
        requestId: req.requestId,
      });
      return;
    }
    next();
  });
}

/**
 * RBAC invariants for member management:
 * - Prevent self-promotion / self-role-change
 * - Only OWNER can change someone to/from OWNER or modify another OWNER
 * - Prevent removing or demoting the last active OWNER
 */
export function validateMemberMutation(params: {
  actorUserId: string;
  actorRole: TenantRole;
  targetMember: TenantMemberRecord;
  allMembers: TenantMemberRecord[];
  nextRole?: TenantRole;
  nextStatus?: MembershipStatus;
  isDelete?: boolean;
}): { ok: true } | { ok: false; status: number; error: string } {
  const { actorUserId, actorRole, targetMember, allMembers, nextRole, nextStatus, isDelete } =
    params;

  if (actorRole !== 'OWNER' && actorRole !== 'ADMIN') {
    return { ok: false, status: 403, error: 'Only OWNER or ADMIN can manage team members.' };
  }

  if (targetMember.userId === actorUserId && nextRole && nextRole !== targetMember.role) {
    return {
      ok: false,
      status: 403,
      error: 'Members cannot modify their own role. Ask another organization owner.',
    };
  }

  if (targetMember.role === 'OWNER' && actorRole !== 'OWNER') {
    return {
      ok: false,
      status: 403,
      error: 'Only an organization OWNER can modify or remove another OWNER.',
    };
  }

  if (nextRole === 'OWNER' && actorRole !== 'OWNER') {
    return {
      ok: false,
      status: 403,
      error: 'Only an organization OWNER can promote a member to OWNER.',
    };
  }

  const activeOwners = allMembers.filter(
    (m) => m.role === 'OWNER' && m.status === 'ACTIVE' && !m.deletedAt
  );
  const targetIsLastActiveOwner =
    targetMember.role === 'OWNER' &&
    targetMember.status === 'ACTIVE' &&
    activeOwners.length <= 1;

  const losingOwnerRole =
    isDelete ||
    (nextRole !== undefined && nextRole !== 'OWNER') ||
    (nextStatus !== undefined && nextStatus !== 'ACTIVE');

  if (targetIsLastActiveOwner && losingOwnerRole) {
    return {
      ok: false,
      status: 409,
      error:
        'Cannot remove, suspend, or demote the last active organization OWNER. Transfer ownership first.',
    };
  }

  return { ok: true };
}
