import { describe, expect, it } from 'vitest';
import { nextPathForTab, pathForTab, tabFromPath, TAB_PATHS, type NavTab } from './routes';

describe('app tab routing', () => {
  it('round-trips every tab through its path', () => {
    for (const tab of Object.keys(TAB_PATHS) as NavTab[]) {
      expect(tabFromPath(pathForTab(tab))).toBe(tab);
    }
  });

  it('ignores non-app paths so the landing page and legal routes are untouched', () => {
    expect(tabFromPath('/')).toBeNull();
    expect(tabFromPath('/privacy')).toBeNull();
    expect(tabFromPath('/application')).toBe(null);
  });

  it('tolerates trailing slashes and case, and falls back to overview for unknown app paths', () => {
    expect(tabFromPath('/app/Orders/')).toBe('data');
    expect(tabFromPath('/app/does-not-exist')).toBe('overview');
  });

  it('only asks for a URL change when the path differs', () => {
    expect(nextPathForTab('/', 'overview')).toBeNull();
    expect(nextPathForTab('/app', 'overview')).toBeNull();
    expect(nextPathForTab('/', 'customers')).toBe('/app/risk/customers');
    expect(nextPathForTab('/app/orders/', 'data')).toBeNull();
  });
});
