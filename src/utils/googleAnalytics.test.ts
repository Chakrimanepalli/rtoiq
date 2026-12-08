import { describe, expect, it } from 'vitest';
import { getGaMeasurementId } from './googleAnalytics';

describe('getGaMeasurementId', () => {
  it('is off when unset, empty or malformed', () => {
    expect(getGaMeasurementId(undefined)).toBeNull();
    expect(getGaMeasurementId('')).toBeNull();
    expect(getGaMeasurementId('UA-12345-1')).toBeNull();
    expect(getGaMeasurementId('G-<script>')).toBeNull();
  });
  it('accepts a GA4 measurement id', () => {
    expect(getGaMeasurementId(' g-abc123XYZ ')).toBe('G-ABC123XYZ');
  });
});
