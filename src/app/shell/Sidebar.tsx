import type React from 'react';
import {
  FileSpreadsheet,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sun,
  UserCircle,
} from 'lucide-react';
import { RtoiqLogo } from '../../components/RtoiqLogo';
import type { CurrencyCode, CurrencyConfig } from '../../utils/currency';
import { WORLD_CURRENCIES } from '../../utils/currency';
import type { NavTab } from '../routes';
import { NavLink } from './NavLink';
import type { NavGroup, NavItem } from './navigation';

export interface TenantOption {
  id: string;
  name: string;
  role: string;
}

export interface WorkspaceSwitcherProps {
  tenants: TenantOption[];
  activeTenantId: string;
  onSwitchTenant: (id: string) => void;
  isAddingTenant: boolean;
  onToggleAddTenant: () => void;
  newTenantName: string;
  onNewTenantNameChange: (v: string) => void;
  onCreateTenant: (e: React.FormEvent) => void;
  storeName: string;
  storeWorkspaces: string[];
  onSwitchStore: (name: string) => void;
  isAddingStore: boolean;
  onToggleAddStore: () => void;
  newStoreName: string;
  onNewStoreNameChange: (v: string) => void;
  onCreateStore: (e: React.FormEvent) => void;
}

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  activeTab: NavTab;
  onNavigate: (tab: NavTab) => void;
  groups: NavGroup[];
  settingsItem: NavItem;
  roleLabel: string;
  workspace: WorkspaceSwitcherProps;
  onOpenIntake: () => void;
  demo: {
    onLoadSample: () => void;
    onLoadRing: () => void;
    onLoad10k: () => void;
    onLoadMessyCsv: () => void;
  };
  currencyCode: CurrencyCode;
  currencyCfg: CurrencyConfig;
  onCurrencyChange: (code: CurrencyCode) => void;
  convertSampleRates: boolean;
  onToggleConvert: () => void;
  piiMaskingEnabled: boolean;
  onTogglePii: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  account: {
    visible: boolean;
    email: string | null;
    syncLabel: string;
    onOpenAccount: () => void;
    onSignOut: () => void;
  };
}

const fieldCls =
  'w-full min-w-0 h-8 rounded-md border border-border-strong bg-surface px-2 text-sm text-fg cursor-pointer focus-visible:outline-2';
const sectionLabelCls = 'text-xs font-medium text-fg-subtle';
const smallBtnCls =
  'h-8 px-2.5 shrink-0 rounded-md border border-border bg-surface text-sm text-fg hover:bg-surface-muted cursor-pointer';

function WorkspaceSwitcher(p: WorkspaceSwitcherProps) {
  return (
    <div className="space-y-3">
      {p.tenants.length > 0 && (
        <div className="space-y-1">
          <label htmlFor="sidebar-org" className={sectionLabelCls}>
            Organization
          </label>
          <div className="flex items-center gap-1.5">
            <select
              id="sidebar-org"
              value={p.activeTenantId}
              onChange={(e) => p.onSwitchTenant(e.target.value)}
              className={fieldCls}
            >
              {p.tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.role})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={p.onToggleAddTenant}
              aria-label="Create organization"
              aria-expanded={p.isAddingTenant}
              title="Create organization"
              className={smallBtnCls}
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          {p.isAddingTenant && (
            <form onSubmit={p.onCreateTenant} className="flex items-center gap-1.5">
              <input
                type="text"
                maxLength={100}
                value={p.newTenantName}
                onChange={(e) => p.onNewTenantNameChange(e.target.value)}
                placeholder="New organization name"
                aria-label="New organization name"
                className="flex-1 min-w-0 h-8 rounded-md border border-border-strong bg-surface px-2 text-sm text-fg"
              />
              <button type="submit" className="h-8 px-2.5 rounded-md bg-primary text-primary-fg text-sm font-medium cursor-pointer">
                Add
              </button>
            </form>
          )}
        </div>
      )}

      <div className="space-y-1">
        <label htmlFor="sidebar-store" className={sectionLabelCls}>
          Store workspace
        </label>
        <div className="flex items-center gap-1.5">
          <select
            id="sidebar-store"
            value={p.storeName}
            onChange={(e) => p.onSwitchStore(e.target.value)}
            className={fieldCls}
          >
            {p.storeWorkspaces.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={p.onToggleAddStore}
            aria-label="Create store workspace"
            aria-expanded={p.isAddingStore}
            title="Create store workspace"
            className={smallBtnCls}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
        {p.isAddingStore && (
          <form onSubmit={p.onCreateStore} className="flex items-center gap-1.5">
            <input
              type="text"
              maxLength={100}
              value={p.newStoreName}
              onChange={(e) => p.onNewStoreNameChange(e.target.value)}
              placeholder="New store name"
              aria-label="New store name"
              className="flex-1 min-w-0 h-8 rounded-md border border-border-strong bg-surface px-2 text-sm text-fg"
            />
            <button type="submit" className="h-8 px-2.5 rounded-md bg-primary text-primary-fg text-sm font-medium cursor-pointer">
              Add
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function Sidebar(p: SidebarProps) {
  const { collapsed } = p;
  const ThemeIcon = p.theme === 'dark' ? Sun : Moon;
  return (
    <aside
      aria-label="Sidebar"
      className={`hidden lg:flex ${
        collapsed ? 'lg:w-16' : 'lg:w-60'
      } shrink-0 flex-col border-r border-border bg-surface lg:sticky lg:top-0 lg:h-screen transition-[width] duration-200`}
    >
      {/* Brand + collapse */}
      <div className={`flex items-center gap-2 h-14 border-b border-border ${collapsed ? 'justify-center px-2' : 'justify-between px-4'}`}>
        {!collapsed && (
          <button
            type="button"
            onClick={() => p.onNavigate('overview')}
            aria-label="RTOIQ home, go to Overview"
            className="min-w-0 cursor-pointer"
          >
            <RtoiqLogo variant="full" className="h-6 w-auto" />
          </button>
        )}
        <button
          type="button"
          onClick={p.onToggleCollapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="p-2 rounded-md text-fg-subtle hover:text-fg hover:bg-surface-muted cursor-pointer shrink-0"
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" aria-hidden="true" /> : <PanelLeftClose className="w-4 h-4" aria-hidden="true" />}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {!collapsed && (
          <>
            <WorkspaceSwitcher {...p.workspace} />
            <p className="text-xs text-fg-subtle -mt-2 truncate" title={p.roleLabel}>Access: {p.roleLabel}</p>
          </>
        )}

        <button
          type="button"
          onClick={p.onOpenIntake}
          title="Add or upload orders"
          aria-label={collapsed ? 'Add or upload orders' : undefined}
          className={`w-full inline-flex items-center justify-center gap-2 h-9 rounded-md bg-primary text-primary-fg text-sm font-medium hover:bg-primary-hover transition-colors cursor-pointer ${
            collapsed ? 'px-0' : 'px-3'
          }`}
        >
          <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
          {!collapsed && <span>Add or upload orders</span>}
        </button>

        <nav aria-label="Main navigation" className="space-y-4">
          {p.groups.map((group) => (
            <div key={group.id} role="group" aria-labelledby={collapsed ? undefined : `nav-group-${group.id}`}>
              {!collapsed && (
                <div id={`nav-group-${group.id}`} className="px-3 pb-1 text-xs font-medium text-fg-subtle">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <NavLink
                    key={item.id}
                    item={item}
                    active={p.activeTab === item.id}
                    collapsed={collapsed}
                    onSelect={() => p.onNavigate(item.id)}
                  />
                ))}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Footer: settings, preferences, account */}
      <div className="border-t border-border px-3 py-3 space-y-3">
        <NavLink
          item={p.settingsItem}
          active={p.activeTab === p.settingsItem.id}
          collapsed={collapsed}
          onSelect={() => p.onNavigate(p.settingsItem.id)}
        />

        {collapsed ? (
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={p.account.onOpenAccount}
              aria-label="Account"
              title={p.account.email || 'Account'}
              className="p-2 rounded-md text-fg-subtle hover:text-fg hover:bg-surface-muted cursor-pointer"
            >
              <UserCircle className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={p.onToggleTheme}
              aria-label={p.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title="Switch theme"
              className="p-2 rounded-md text-fg-subtle hover:text-fg hover:bg-surface-muted cursor-pointer"
            >
              <ThemeIcon className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <>
            <details className="group rounded-md">
              <summary className="cursor-pointer list-none px-3 h-8 flex items-center justify-between text-sm text-fg-muted hover:text-fg rounded-md hover:bg-surface-muted">
                <span>Sample data</span>
                <span className="text-xs text-fg-subtle group-open:hidden">Show</span>
                <span className="text-xs text-fg-subtle hidden group-open:inline">Hide</span>
              </summary>
              <div className="pt-2 px-1 space-y-1.5">
                <p className="text-xs text-fg-subtle px-2">Demo orders for exploring. Not your store's data.</p>
                <div className="grid grid-cols-3 gap-1">
                  <button type="button" onClick={p.demo.onLoadSample} className="h-8 rounded-md border border-border text-xs text-fg hover:bg-surface-muted cursor-pointer">
                    70 orders
                  </button>
                  <button type="button" onClick={p.demo.onLoadRing} className="h-8 rounded-md border border-border text-xs text-fg hover:bg-surface-muted cursor-pointer" title="70 orders plus a shared-phone ring">
                    73 + ring
                  </button>
                  <button type="button" onClick={p.demo.onLoad10k} className="h-8 rounded-md border border-border text-xs text-fg hover:bg-surface-muted cursor-pointer">
                    10k orders
                  </button>
                </div>
                <button
                  type="button"
                  onClick={p.demo.onLoadMessyCsv}
                  className="w-full inline-flex items-center justify-center gap-1.5 h-8 rounded-md border border-border text-xs text-fg hover:bg-surface-muted cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                  Load messy CSV demo
                </button>
              </div>
            </details>

            <div className="flex items-center gap-1.5">
              <select
                aria-label="Store currency"
                value={p.currencyCode}
                onChange={(e) => p.onCurrencyChange(e.target.value as CurrencyCode)}
                className="flex-1 min-w-0 h-8 rounded-md border border-border-strong bg-surface px-2 text-sm text-fg cursor-pointer"
              >
                {WORLD_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol.trim()})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={p.onTogglePii}
                aria-pressed={p.piiMaskingEnabled}
                title="Hide customer phone numbers and addresses on screen"
                className="h-8 px-2 rounded-md border border-border text-xs text-fg-muted hover:text-fg hover:bg-surface-muted cursor-pointer whitespace-nowrap"
              >
                {p.piiMaskingEnabled ? 'Show PII' : 'Mask PII'}
              </button>
              <button
                type="button"
                onClick={p.onToggleTheme}
                aria-label={p.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                title="Switch theme"
                className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-border text-fg-muted hover:text-fg hover:bg-surface-muted cursor-pointer"
              >
                <ThemeIcon className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {p.currencyCode !== 'INR' && (
              <button
                type="button"
                onClick={p.onToggleConvert}
                className="text-xs text-fg-muted hover:text-fg underline cursor-pointer block truncate"
              >
                1 INR = {p.currencyCfg.rateFromInr} {p.currencyCfg.code} ({p.convertSampleRates ? 'converted' : '1:1 raw'})
              </button>
            )}

            {p.account.visible && (
              <div className="pt-3 border-t border-border space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-fg">{p.account.email || 'Preview session'}</span>
                  <button
                    type="button"
                    onClick={p.account.onOpenAccount}
                    className="text-xs text-fg-muted hover:text-fg underline cursor-pointer shrink-0"
                  >
                    {p.account.email ? 'Switch' : 'Sign in'}
                  </button>
                </div>
                <div className="flex items-center justify-between text-xs text-fg-subtle">
                  <span className="truncate">{p.account.syncLabel}</span>
                  <button
                    type="button"
                    onClick={p.account.onSignOut}
                    className="inline-flex items-center gap-1 hover:text-fg cursor-pointer shrink-0"
                  >
                    <LogOut className="w-3 h-3" aria-hidden="true" />
                    {p.account.email ? 'Sign out' : 'Home'}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
