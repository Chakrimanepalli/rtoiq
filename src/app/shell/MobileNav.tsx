import { useEffect, useRef, useState } from 'react';
import { Menu, Moon, Plus, Sun, X } from 'lucide-react';
import { RtoiqLogo } from '../../components/RtoiqLogo';
import type { CurrencyCode } from '../../utils/currency';
import { WORLD_CURRENCIES } from '../../utils/currency';
import type { NavTab } from '../routes';
import type { NavItem } from './navigation';

interface TopBarProps {
  storeName: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenIntake: () => void;
  onHome: () => void;
}

/** Sticky top bar shown below the lg breakpoint. */
export function MobileTopBar(p: TopBarProps) {
  const ThemeIcon = p.theme === 'dark' ? Sun : Moon;
  return (
    <header className="lg:hidden sticky top-0 z-30 h-14 bg-surface/95 backdrop-blur-xs border-b border-border px-4 flex items-center justify-between gap-2">
      <button type="button" onClick={p.onHome} aria-label="RTOIQ home, go to Overview" className="text-left min-w-0 cursor-pointer flex flex-col">
        <RtoiqLogo variant="full" className="h-5 w-auto" />
        <span className="text-xs text-fg-muted truncate">{p.storeName}</span>
      </button>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={p.onToggleTheme}
          aria-label={p.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="h-10 w-10 inline-flex items-center justify-center rounded-md border border-border text-fg-muted cursor-pointer"
        >
          <ThemeIcon className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={p.onOpenIntake}
          className="h-10 inline-flex items-center gap-1.5 px-3 rounded-md bg-primary text-primary-fg text-sm font-medium cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add orders</span>
        </button>
      </div>
    </header>
  );
}

interface BottomNavProps {
  activeTab: NavTab;
  onNavigate: (tab: NavTab) => void;
  /** Up to four primary destinations; the rest live in the More sheet. */
  primary: NavItem[];
  more: NavItem[];
  currencyCode: CurrencyCode;
  onCurrencyChange: (code: CurrencyCode) => void;
  piiMaskingEnabled: boolean;
  onTogglePii: () => void;
  workspaceLabel: string;
}

/** Bottom navigation with a More sheet, shown below the lg breakpoint. */
export function MobileBottomNav(p: BottomNavProps) {
  const [open, setOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreActive = p.more.some((i) => i.id === p.activeTab);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    sheetRef.current?.querySelector<HTMLElement>('button, select')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      (prev ?? moreBtnRef.current)?.focus();
    };
  }, [open]);

  const go = (tab: NavTab) => {
    setOpen(false);
    p.onNavigate(tab);
  };

  const itemCls = (active: boolean) =>
    `relative min-h-14 flex flex-col items-center justify-center gap-0.5 text-xs cursor-pointer transition-colors ${
      active ? 'text-primary font-semibold' : 'text-fg-muted'
    }`;

  return (
    <>
      <nav
        aria-label="Main navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-border grid pb-[env(safe-area-inset-bottom)]"
        style={{ gridTemplateColumns: `repeat(${p.primary.length + 1}, minmax(0, 1fr))` }}
      >
        {p.primary.map((item) => {
          const active = p.activeTab === item.id;
          const { Icon } = item;
          return (
            <button key={item.id} type="button" onClick={() => go(item.id)} aria-current={active ? 'page' : undefined} className={itemCls(active)}>
              {active && <span aria-hidden="true" className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-primary" />}
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span className="truncate max-w-full px-1">{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          ref={moreBtnRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={itemCls(moreActive)}
        >
          {moreActive && <span aria-hidden="true" className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-primary" />}
          <Menu className="w-5 h-5" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>

      {open && (
        <div className="lg:hidden fixed inset-0 z-50 flex items-end" role="presentation">
          <button type="button" aria-label="Close menu" tabIndex={-1} onClick={() => setOpen(false)} className="absolute inset-0 bg-black/40 cursor-default" />
          <div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-more-title"
            className="relative w-full rounded-t-xl bg-surface border-t border-border p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-4 shadow-lg"
          >
            <div className="flex items-center justify-between">
              <h2 id="mobile-more-title" className="text-base font-semibold text-fg">
                More
              </h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="h-10 w-10 inline-flex items-center justify-center rounded-md text-fg-muted hover:bg-surface-muted cursor-pointer">
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-1">
              {p.more.map((item) => {
                const { Icon } = item;
                const active = p.activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => go(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full h-12 px-3 flex items-center gap-3 rounded-md text-sm cursor-pointer ${
                      active ? 'bg-primary text-primary-fg font-medium' : 'text-fg hover:bg-surface-muted'
                    }`}
                  >
                    <Icon className="w-5 h-5" aria-hidden="true" />
                    <span className="flex-1 text-left">{item.label}</span>
                    {typeof item.count === 'number' && (
                      <span className="text-xs tabular-nums opacity-80">
                        {item.count.toLocaleString()}
                        <span className="sr-only"> {item.countLabel}</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="pt-3 border-t border-border grid grid-cols-2 gap-2">
              <select
                aria-label="Store currency"
                value={p.currencyCode}
                onChange={(e) => p.onCurrencyChange(e.target.value as CurrencyCode)}
                className="h-10 rounded-md border border-border-strong bg-surface px-2 text-sm text-fg"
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
                className="h-10 rounded-md border border-border text-sm text-fg cursor-pointer"
              >
                {p.piiMaskingEnabled ? 'Show PII' : 'Mask PII'}
              </button>
            </div>
            <p className="text-xs text-fg-subtle">{p.workspaceLabel}</p>
          </div>
        </div>
      )}
    </>
  );
}
