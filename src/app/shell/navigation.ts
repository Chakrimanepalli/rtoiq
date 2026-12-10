import { BarChart3, FileSpreadsheet, FileText, MapPin, Settings, Truck, Users, type LucideIcon } from 'lucide-react';
import type { NavTab } from '../routes';

export interface NavCounts {
  highRiskCustomers: number;
  pincodes: number;
  totalOrders: number;
  unreadAlerts: number;
}

export interface NavItem {
  id: NavTab;
  label: string;
  /** Short label for the mobile bottom bar. */
  shortLabel: string;
  Icon: LucideIcon;
  count?: number;
  /** Accessible description of what the count means. */
  countLabel?: string;
  countTone?: 'danger' | 'warning' | 'neutral' | 'accent';
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

/**
 * Grouped navigation (docs/design/INFORMATION_ARCHITECTURE.md §3).
 * Groups for RTO analytics and Reports are added in later phases.
 */
export function buildNavGroups(counts: NavCounts, postalLabel: string): {
  groups: NavGroup[];
  settings: NavItem;
} {
  return {
    groups: [
      {
        id: 'monitor',
        label: 'Monitor',
        items: [{ id: 'overview', label: 'Overview', shortLabel: 'Overview', Icon: BarChart3 }],
      },
      {
        id: 'risk',
        label: 'Risk',
        items: [
          {
            id: 'customers',
            label: 'Customers',
            shortLabel: 'Customers',
            Icon: Users,
            count: counts.highRiskCustomers,
            countLabel: 'high-risk customers',
            countTone: 'danger',
          },
        ],
      },
      {
        id: 'logistics',
        label: 'Logistics',
        items: [
          {
            id: 'pincode',
            label: `${postalLabel}s`,
            shortLabel: `${postalLabel}s`,
            Icon: MapPin,
            count: counts.pincodes,
            countLabel: `${postalLabel.toLowerCase()}s`,
            countTone: 'neutral',
          },
          { id: 'couriers', label: 'Couriers', shortLabel: 'Couriers', Icon: Truck },
        ],
      },
      {
        id: 'data',
        label: 'Data',
        items: [
          {
            id: 'data',
            label: 'Orders',
            shortLabel: 'Orders',
            Icon: FileSpreadsheet,
            count: counts.totalOrders,
            countLabel: 'orders',
            countTone: 'neutral',
          },
          { id: 'reports', label: 'Reports', shortLabel: 'Reports', Icon: FileText },
        ],
      },
    ],
    settings: {
      id: 'rules',
      label: 'Settings',
      shortLabel: 'Settings',
      Icon: Settings,
      count: counts.unreadAlerts > 0 ? counts.unreadAlerts : undefined,
      countLabel: 'unread alerts',
      countTone: 'accent',
    },
  };
}

export const PAGE_TITLES: Record<NavTab, (postalLabel: string) => string> = {
  overview: () => 'Overview',
  customers: () => 'Customers',
  pincode: (p) => `${p} performance`,
  couriers: () => 'Courier performance',
  data: () => 'Orders',
  reports: () => 'Reports',
  rules: () => 'Settings',
};

export const PAGE_SECTIONS: Record<NavTab, string> = {
  overview: 'Monitor',
  customers: 'Risk',
  pincode: 'Logistics',
  couriers: 'Logistics',
  data: 'Data',
  reports: 'Data',
  rules: 'Workspace',
};
