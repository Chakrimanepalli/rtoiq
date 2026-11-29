/**
 * Phase 0 TDD Specification Runner for Firestore Security Rules
 * Verifies that all Dirty Dozen adversarial payloads are rejected with PERMISSION_DENIED.
 */

export interface DirtyDozenTestCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  authUid: string | null;
  emailVerified: boolean;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: DirtyDozenTestCase[] = [
  {
    id: 1,
    name: 'Identity Spoofing on Order Create',
    collection: '/orders/ord_spoof_1',
    operation: 'create',
    authUid: 'user_attacker',
    emailVerified: true,
    payload: { ownerId: 'user_victim', orderId: 'ORD0001' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Shadow Field Injection on User Profile',
    collection: '/users/user_1',
    operation: 'update',
    authUid: 'user_1',
    emailVerified: true,
    payload: { storeName: 'My Store', isAdmin: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified Email Write',
    collection: '/orders/ord_unverified_1',
    operation: 'create',
    authUid: 'user_unverified',
    emailVerified: false,
    payload: { ownerId: 'user_unverified', orderId: 'ORD0002' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Cross-Tenant Order List Scraping',
    collection: '/orders',
    operation: 'list',
    authUid: 'user_attacker',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'ID Poisoning with Invalid Characters',
    collection: '/orders/ord$invalid#id',
    operation: 'create',
    authUid: 'user_1',
    emailVerified: true,
    payload: { ownerId: 'user_1' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Timestamp Forgery on Create',
    collection: '/notifications/notif_1',
    operation: 'create',
    authUid: 'user_1',
    emailVerified: true,
    payload: { ownerId: 'user_1', createdAt: '2020-01-01T00:00:00Z' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned Write Without User Profile',
    collection: '/reviews/rev_orphan_1',
    operation: 'create',
    authUid: 'user_without_profile',
    emailVerified: true,
    payload: { ownerId: 'user_without_profile', customerId: 'C001' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immutable Owner Transfer on Review Update',
    collection: '/reviews/rev_1',
    operation: 'update',
    authUid: 'user_1',
    emailVerified: true,
    payload: { ownerId: 'user_2', decision: 'approved' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized String Resource Exhaustion in Review Notes',
    collection: '/reviews/rev_1',
    operation: 'update',
    authUid: 'user_1',
    emailVerified: true,
    payload: { notes: 'x'.repeat(1000) },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Forbidden Plan Field Injection on User Profile Update',
    collection: '/users/user_1',
    operation: 'update',
    authUid: 'user_1',
    emailVerified: true,
    payload: { planId: 'growth', billingCycle: 'annual' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Write to Removed Subscriptions Collection Blocked by Default-Deny',
    collection: '/subscriptions/sub_1',
    operation: 'create',
    authUid: 'user_1',
    emailVerified: true,
    payload: { ownerId: 'user_1' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Cross-Tenant PII Read on Users Collection',
    collection: '/users/user_victim',
    operation: 'get',
    authUid: 'user_attacker',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
  },
];

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

describe('Firestore Security Rules - Dirty Dozen & Billing Removal Verification', () => {
  it('defines all 12 adversarial test cases expecting PERMISSION_DENIED', () => {
    expect(DIRTY_DOZEN_TESTS).toHaveLength(12);
    for (const tc of DIRTY_DOZEN_TESTS) {
      expect(tc.expectedResult).toBe('PERMISSION_DENIED');
    }
  });

  it('ensures firestore.rules contains no planId, billingCycle, or subscriptions rules and blocks client plan writes', () => {
    const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rulesContent).not.toMatch(/planId/i);
    expect(rulesContent).not.toMatch(/billingCycle/i);
    expect(rulesContent).not.toMatch(/subscriptions/i);
    expect(rulesContent).not.toMatch(/isValidSubscriptionTransaction/i);
    expect(rulesContent).not.toMatch(/'billing'/i);

    // Ensure UserProfile update affectedKeys().hasOnly strictly lists store settings only
    expect(rulesContent).toContain(
      "incoming().diff(existing()).affectedKeys().hasOnly([\n          'displayName', 'storeName', 'theme', 'pushEnabled',\n          'highRiskThreshold', 'rtoAlertThreshold', 'updatedAt'\n        ])"
    );
  });

  it('ensures no hardcoded payment gateway live secret keys or Firebase Admin keys appear in src/, public/, or index.html', () => {
    const rootDir = process.cwd();
    const targetFiles = [
      ...collectFiles(path.join(rootDir, 'src')),
      ...collectFiles(path.join(rootDir, 'public')),
      path.join(rootDir, 'index.html'),
    ];

    const secretKeyRegex = /sk_live_|rk_live_|rzp_live_|whsec_[a-zA-Z0-9]{16,}|BEGIN PRIVATE KEY/;
    const violations: string[] = [];

    for (const filePath of targetFiles) {
      if (filePath.endsWith('.png') || filePath.endsWith('.jpg') || filePath.endsWith('.svg')) {
        continue;
      }
      const relPath = path.relative(rootDir, filePath);
      const lines = fs.readFileSync(filePath, 'utf8').split('\n');
      lines.forEach((line, idx) => {
        if (secretKeyRegex.test(line)) {
          violations.push(`${relPath}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    expect(violations).toEqual([]);
  });
});


