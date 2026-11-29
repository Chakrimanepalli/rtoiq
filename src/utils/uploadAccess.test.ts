import { describe, expect, it } from 'vitest';
import { canConfirmImport, canUploadOwnData } from './uploadAccess';

describe('upload access', () => {
  it('blocks anonymous visitors from uploading', () => {
    expect(canUploadOwnData(null)).toBe(false);
    expect(canUploadOwnData(undefined)).toBe(false);
  });

  it('blocks a user object without a real uid', () => {
    expect(canUploadOwnData({ uid: '' })).toBe(false);
    expect(canUploadOwnData({ uid: '   ' })).toBe(false);
  });

  it('allows a signed-in account to upload', () => {
    expect(canUploadOwnData({ uid: 'firebase-uid-123' })).toBe(true);
  });

  it('lets anyone confirm the built-in demo import but only signed-in users confirm real files', () => {
    expect(canConfirmImport(null, true)).toBe(true);
    expect(canConfirmImport(null, false)).toBe(false);
    expect(canConfirmImport({ uid: 'u1' }, false)).toBe(true);
  });
});
