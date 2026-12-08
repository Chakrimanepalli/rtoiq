import { describe, expect, it } from 'vitest';
import { getGoogleTag } from './googleAnalytics';

describe('getGoogleTag', () => {
  it('is off when unset, empty or malformed', () => {
    expect(getGoogleTag(undefined)).toBeNull();
    expect(getGoogleTag('')).toBeNull();
    expect(getGoogleTag('UA-12345-1')).toBeNull();
    expect(getGoogleTag('G-<script>')).toBeNull();
    expect(getGoogleTag('GTM-"x')).toBeNull();
  });
  it('accepts a GA4 measurement id', () => {
    expect(getGoogleTag(' g-abc123XYZ ')).toEqual({ kind: 'ga4', id: 'G-ABC123XYZ' });
  });
  it('accepts a Tag Manager container id', () => {
    expect(getGoogleTag('GTM-5FTQHMFZ')).toEqual({ kind: 'gtm', id: 'GTM-5FTQHMFZ' });
  });
});
