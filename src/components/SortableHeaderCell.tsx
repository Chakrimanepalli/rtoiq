import React from 'react';
import { ArrowUp, ArrowUpDown } from 'lucide-react';

export interface SortableHeaderCellProps {
  label: string;
  active: boolean;
  direction: 'asc' | 'desc';
  align?: 'left' | 'right';
  onClick: () => void;
}

export const SortableHeaderCell: React.FC<SortableHeaderCellProps> = ({
  label,
  active,
  direction,
  align = 'left',
  onClick,
}) => {
  const isRight = align === 'right';

  return (
    <th
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`py-2 px-3 font-medium transition-colors duration-200 ${
        isRight ? 'text-right' : 'text-left'
      }`}
    >
      <button
        type="button"
        onClick={onClick}
        className={`group inline-flex items-center gap-1.5 px-2 py-1 -mx-2 -my-1 rounded cursor-pointer whitespace-nowrap transition-colors duration-200 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${
          isRight ? 'justify-end' : 'justify-start'
        } ${
          active
            ? 'text-slate-900 dark:text-white font-semibold bg-slate-200/75 dark:bg-slate-800/80 shadow-[inset_0_-2px_0_0_rgba(15,23,42,0.7)] dark:shadow-[inset_0_-2px_0_0_rgba(241,245,249,0.75)]'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/40 dark:hover:bg-slate-800/40'
        }`}
      >
        <span>{label}</span>
        <span
          className={`inline-flex items-center justify-center transition-transform duration-200 ease-out ${
            active
              ? direction === 'desc'
                ? 'rotate-180 text-slate-900 dark:text-white'
                : 'rotate-0 text-slate-900 dark:text-white'
              : 'rotate-0 opacity-45 group-hover:opacity-90'
          }`}
        >
          {active ? (
            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
          )}
        </span>
      </button>
    </th>
  );
};
