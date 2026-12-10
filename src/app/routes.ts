/**
 * App-tab URL routing (History API, no router dependency).
 * See docs/design/INFORMATION_ARCHITECTURE.md §1.
 *
 * The five existing tabs keep their internal ids; only their URLs are new.
 * `/` stays a valid home for the Overview tab so existing links keep working.
 */
export type NavTab = 'overview' | 'customers' | 'pincode' | 'couriers' | 'data' | 'reports' | 'rules';

export const TAB_PATHS: Record<NavTab, string> = {
  overview: '/app',
  customers: '/app/risk/customers',
  pincode: '/app/pincodes',
  couriers: '/app/couriers',
  data: '/app/orders',
  reports: '/app/reports',
  rules: '/app/settings',
};

/** Returns the tab for an app path, or null when the path is not an app route. */
export function tabFromPath(pathname: string): NavTab | null {
  const cleaned = String(pathname || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '');
  if (!cleaned.startsWith('/app')) return null;
  const exact = (Object.keys(TAB_PATHS) as NavTab[]).find((t) => TAB_PATHS[t] === cleaned);
  if (exact) return exact;
  // Unknown /app/* paths fall back to Overview rather than a blank screen.
  if (cleaned === '/app' || cleaned.startsWith('/app/')) return 'overview';
  return null;
}

export function pathForTab(tab: NavTab): string {
  return TAB_PATHS[tab];
}

/**
 * Decides whether the address bar should change when the active tab changes.
 * Returns the path to push, or null to leave the URL alone.
 */
export function nextPathForTab(currentPath: string, tab: NavTab): string | null {
  const cleaned = String(currentPath || '/').replace(/\/+$/, '') || '/';
  // Overview on the bare home URL is already correct.
  if (tab === 'overview' && cleaned === '/') return null;
  const target = pathForTab(tab);
  return cleaned.toLowerCase() === target ? null : target;
}
