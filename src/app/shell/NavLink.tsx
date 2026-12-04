import type { NavItem } from './navigation';

const TONE: Record<NonNullable<NavItem['countTone']>, string> = {
  danger: 'text-danger',
  warning: 'text-warning',
  neutral: 'text-fg-muted',
  accent: 'text-accent',
};

interface Props {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  onSelect: () => void;
}

export function NavLink({ item, active, collapsed, onSelect }: Props) {
  const { Icon } = item;
  const showCount = !collapsed && typeof item.count === 'number';
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? item.label : undefined}
      aria-label={
        collapsed && typeof item.count === 'number'
          ? `${item.label}, ${item.count.toLocaleString()} ${item.countLabel ?? ''}`.trim()
          : undefined
      }
      className={`group w-full flex items-center ${
        collapsed ? 'justify-center px-2' : 'justify-between px-3'
      } h-9 rounded-md text-sm transition-colors cursor-pointer whitespace-nowrap ${
        active
          ? 'bg-primary text-primary-fg font-medium'
          : 'text-fg-muted hover:bg-surface-muted hover:text-fg'
      }`}
    >
      <span className="inline-flex items-center gap-2.5 min-w-0">
        <Icon
          aria-hidden="true"
          className={`w-4 h-4 shrink-0 ${active ? 'text-primary-fg' : 'text-fg-subtle group-hover:text-fg'}`}
        />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </span>
      {showCount && (
        <span
          className={`text-xs font-medium tabular-nums ${active ? 'text-primary-fg/80' : TONE[item.countTone ?? 'neutral']}`}
        >
          <span aria-hidden="true">{item.count!.toLocaleString()}</span>
          <span className="sr-only">
            {item.count!.toLocaleString()} {item.countLabel}
          </span>
        </span>
      )}
    </button>
  );
}
