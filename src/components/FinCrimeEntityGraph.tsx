import React, { useMemo, useState } from 'react';
import { CustomerRiskProfile, NormalizedOrder, orderGmvValue } from '../utils/riskEngine';
import { maskAddress, maskPhone } from '../utils/currency';

interface Props {
  customers: CustomerRiskProfile[];
  orders: NormalizedOrder[];
  theme: 'light' | 'dark';
  formatCurrency: (val: number) => string;
  postalLabel?: string;
  piiMaskingEnabled?: boolean;
  onSelectCustomer: (cust: CustomerRiskProfile) => void;
  onSimulateSharedRing?: () => void;
}

interface SharedClusterItem {
  attributeType: 'Delivery Address' | 'Phone Number';
  value: string;
  pincode: string;
  accounts: string[];
  totalOrders: number;
  totalSpend: number;
  returnedOrders: number;
  refundedInr: number;
  riskPointsAdded: number;
  severity: 'high' | 'watch';
}

export const FinCrimeEntityGraph: React.FC<Props> = ({
  customers,
  orders,
  formatCurrency,
  postalLabel = 'Postal Code',
  piiMaskingEnabled = false,
  onSelectCustomer,
  onSimulateSharedRing,
}) => {
  const [activeView, setActiveView] = useState<'all' | 'shared' | 'high_loss'>('all');

  const kpiData = useMemo(() => {
    const addressAccounts = new Map<string, Set<string>>();
    const phoneAccounts = new Map<string, Set<string>>();
    const addressStats = new Map<
      string,
      { orders: number; spend: number; returns: number; refundInr: number; pincode: string }
    >();
    const phoneStats = new Map<
      string,
      { orders: number; spend: number; returns: number; refundInr: number; pincode: string }
    >();

    for (const o of orders) {
      if (!o.customerId) continue;
      const val = orderGmvValue(o);

      if (o.address) {
        if (!addressAccounts.has(o.address)) addressAccounts.set(o.address, new Set());
        addressAccounts.get(o.address)!.add(o.customerId);
        const prev = addressStats.get(o.address) || {
          orders: 0,
          spend: 0,
          returns: 0,
          refundInr: 0,
          pincode: o.pincode || 'None',
        };
        prev.orders += 1;
        prev.spend += val;
        if (o.returnFlag) prev.returns += 1;
        if (o.refundFlag) prev.refundInr += val;
        addressStats.set(o.address, prev);
      }

      if (o.phone) {
        if (!phoneAccounts.has(o.phone)) phoneAccounts.set(o.phone, new Set());
        phoneAccounts.get(o.phone)!.add(o.customerId);
        const prev = phoneStats.get(o.phone) || {
          orders: 0,
          spend: 0,
          returns: 0,
          refundInr: 0,
          pincode: o.pincode || 'None',
        };
        prev.orders += 1;
        prev.spend += val;
        if (o.returnFlag) prev.returns += 1;
        if (o.refundFlag) prev.refundInr += val;
        phoneStats.set(o.phone, prev);
      }
    }

    const sharedClusters: SharedClusterItem[] = [];

    addressAccounts.forEach((accSet, addr) => {
      if (accSet.size >= 2) {
        const st = addressStats.get(addr)!;
        sharedClusters.push({
          attributeType: 'Delivery Address',
          value: addr,
          pincode: st.pincode,
          accounts: Array.from(accSet),
          totalOrders: st.orders,
          totalSpend: st.spend,
          returnedOrders: st.returns,
          refundedInr: st.refundInr,
          riskPointsAdded: accSet.size >= 3 ? 20 : 0,
          severity: accSet.size >= 3 ? 'high' : 'watch',
        });
      }
    });

    phoneAccounts.forEach((accSet, phone) => {
      if (accSet.size >= 2) {
        const st = phoneStats.get(phone)!;
        sharedClusters.push({
          attributeType: 'Phone Number',
          value: phone,
          pincode: st.pincode,
          accounts: Array.from(accSet),
          totalOrders: st.orders,
          totalSpend: st.spend,
          returnedOrders: st.returns,
          refundedInr: st.refundInr,
          riskPointsAdded: accSet.size >= 3 ? 20 : 0,
          severity: accSet.size >= 3 ? 'high' : 'watch',
        });
      }
    });

    sharedClusters.sort(
      (a, b) => b.accounts.length - a.accounts.length || b.totalSpend - a.totalSpend
    );

    const totalRefundsInr = orders.reduce(
      (acc, o) => acc + (o.refundFlag ? orderGmvValue(o) : 0),
      0
    );
    const highRiskCustomers = customers.filter((c) => c.riskLevel === 'High');
    const highRiskRefundInr = highRiskCustomers.reduce((acc, c) => acc + c.refundValue, 0);
    const refundConcentrationPct =
      totalRefundsInr > 0 ? Number(((highRiskRefundInr / totalRefundsInr) * 100).toFixed(1)) : 0;

    const multiAccountRingsCount = sharedClusters.filter((c) => c.accounts.length >= 3).length;
    const sharedHouseholdsCount = sharedClusters.filter((c) => c.accounts.length === 2).length;
    const affectedAccountIds = new Set<string>();
    const threePlusAccountIds = new Set<string>();

    sharedClusters.forEach((c) => {
      c.accounts.forEach((id) => affectedAccountIds.add(id));
      if (c.accounts.length >= 3) {
        c.accounts.forEach((id) => threePlusAccountIds.add(id));
      }
    });
    const sharedExposureInr = customers
      .filter((c) => affectedAccountIds.has(c.customerId))
      .reduce((acc, c) => acc + c.spend, 0);

    const customerAuditRows = customers.map((c) => {
      const primaryAddr = c.addresses[0] || 'None';
      const primaryPhone = c.phones[0] || 'None';
      const addrLinkedCount =
        primaryAddr !== 'None' ? addressAccounts.get(primaryAddr)?.size || 1 : 1;
      const phoneLinkedCount =
        primaryPhone !== 'None' ? phoneAccounts.get(primaryPhone)?.size || 1 : 1;
      const maxSharedAccounts = Math.max(addrLinkedCount, phoneLinkedCount);

      const linkedPeers = new Set<string>();
      if (primaryAddr !== 'None' && addressAccounts.has(primaryAddr)) {
        addressAccounts.get(primaryAddr)!.forEach((id) => {
          if (id !== c.customerId) linkedPeers.add(id);
        });
      }
      if (primaryPhone !== 'None' && phoneAccounts.has(primaryPhone)) {
        phoneAccounts.get(primaryPhone)!.forEach((id) => {
          if (id !== c.customerId) linkedPeers.add(id);
        });
      }

      return {
        customer: c,
        primaryAddr,
        primaryPhone,
        addrLinkedCount,
        phoneLinkedCount,
        maxSharedAccounts,
        linkedPeers: Array.from(linkedPeers),
      };
    });

    return {
      uniqueBuyers: customers.length,
      uniqueAddresses: addressAccounts.size,
      uniquePhones: phoneAccounts.size,
      multiAccountRingsCount,
      sharedHouseholdsCount,
      affectedAccountsCount: affectedAccountIds.size,
      threePlusAccountsCount: threePlusAccountIds.size,
      sharedExposureInr,
      highRiskCustomersCount: highRiskCustomers.length,
      highRiskRefundInr,
      totalRefundsInr,
      refundConcentrationPct,
      sharedClusters,
      customerAuditRows,
    };
  }, [customers, orders]);

  const displayedAuditRows = useMemo(() => {
    if (activeView === 'shared') {
      return kpiData.customerAuditRows.filter((r) => r.maxSharedAccounts >= 2);
    }
    if (activeView === 'high_loss') {
      return kpiData.customerAuditRows.filter(
        (r) =>
          r.customer.riskScore >= 30 ||
          r.customer.refundValue > 0 ||
          r.customer.returns >= 2
      );
    }
    return kpiData.customerAuditRows.slice(0, 8);
  }, [kpiData.customerAuditRows, activeView]);

  const activeKpiScope = useMemo(() => {
    const scopeRows =
      activeView === 'all'
        ? kpiData.customerAuditRows
        : displayedAuditRows;
    const buyersCount = scopeRows.length;
    const uniqueAddrSet = new Set(
      scopeRows.map((r) => r.primaryAddr).filter((a) => a && a !== 'None')
    );
    const scopeRefunds = scopeRows.reduce((s, r) => s + r.customer.refundValue, 0);
    const scopeHighRisk = scopeRows.filter((r) => r.customer.riskLevel === 'High');
    const scopeHighRiskRefund = scopeHighRisk.reduce(
      (s, r) => s + r.customer.refundValue,
      0
    );
    const concentrationPct =
      scopeRefunds > 0 ? Number(((scopeHighRiskRefund / scopeRefunds) * 100).toFixed(1)) : 0;
    const sharedInScope = scopeRows.filter((r) => r.maxSharedAccounts >= 2).length;
    const ringCountInScope = scopeRows.filter((r) => r.maxSharedAccounts >= 3).length;

    return {
      buyersCount,
      uniqueAddressesCount: uniqueAddrSet.size,
      scopeRefunds,
      scopeHighRiskCount: scopeHighRisk.length,
      scopeHighRiskRefund,
      concentrationPct,
      sharedInScope,
      ringCountInScope,
    };
  }, [activeView, kpiData.customerAuditRows, displayedAuditRows]);

  return (
    <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]">
      {/* Section Header */}
      <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-white font-display">
            Customers sharing phone or address
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            Finds multiple customer accounts using the same phone number or delivery address.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {kpiData.sharedClusters.length === 0 && onSimulateSharedRing && (
            <button
              type="button"
              onClick={onSimulateSharedRing}
              className="px-3 py-1.5 text-xs font-medium border border-amber-600/40 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Load sample shared address orders (+3 orders)
            </button>
          )}
          <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0B0F17] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveView('all')}
              className={`px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap min-h-[36px] ${
                activeView === 'all'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              All Customers ({kpiData.uniqueBuyers})
            </button>
            <button
              type="button"
              onClick={() => setActiveView('high_loss')}
              className={`px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap min-h-[36px] ${
                activeView === 'high_loss'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              Repeat Returners ({kpiData.customerAuditRows.filter((r) => r.customer.returns >= 2).length})
            </button>
            <button
              type="button"
              onClick={() => setActiveView('shared')}
              className={`px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap min-h-[36px] ${
                activeView === 'shared'
                  ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              Shared Address or Phone ({kpiData.affectedAccountsCount})
            </button>
          </div>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 border-b border-neutral-200 dark:border-neutral-800">
        <div className="p-4 bg-neutral-50/50 dark:bg-[#0B0F17]/40">
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            1. Customers Checked
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold font-mono tabular-nums text-neutral-900 dark:text-white">
              {activeKpiScope.buyersCount.toLocaleString()}
            </span>
            <span className="text-xs text-neutral-500 font-mono">
              customers · {activeKpiScope.uniqueAddressesCount.toLocaleString()} addresses
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-neutral-600 dark:text-neutral-400">
            {activeView === 'all'
              ? kpiData.uniqueAddresses === kpiData.uniqueBuyers
                ? 'Every customer uses a separate delivery address'
                : `${Math.max(0, kpiData.uniqueBuyers - kpiData.uniqueAddresses)} accounts share an existing address`
              : activeView === 'high_loss'
              ? 'Filtered to customers with repeat returns'
              : `${activeKpiScope.sharedInScope} accounts sharing phone or address`}
          </div>
        </div>

        <div className="p-4 bg-neutral-50/50 dark:bg-[#0B0F17]/40">
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            2. Linked Accounts (3+ IDs)
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-2xl font-semibold font-mono tabular-nums ${
                (activeView === 'all' ? kpiData.multiAccountRingsCount : activeKpiScope.ringCountInScope) > 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-good'
              }`}
            >
              {activeView === 'all'
                ? kpiData.multiAccountRingsCount === 0
                  ? '0 Groups'
                  : `${kpiData.multiAccountRingsCount} Group(s)`
                : `${activeKpiScope.ringCountInScope} Customer(s)`}
            </span>
            {activeView === 'all' && kpiData.affectedAccountsCount > 0 && (
              <span className="text-xs font-mono text-red-600 dark:text-red-400">
                ({kpiData.threePlusAccountsCount} linked)
              </span>
            )}
          </div>
          <div className="mt-1.5 text-[11px] text-neutral-600 dark:text-neutral-400">
            {kpiData.multiAccountRingsCount > 0
              ? `${formatCurrency(kpiData.sharedExposureInr)} order value across linked accounts`
              : 'No 3+ account phone or address matches found'}
          </div>
        </div>

        <div className="p-4 bg-neutral-50/50 dark:bg-[#0B0F17]/40">
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            3. High Risk Refund Share
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold font-mono tabular-nums text-red-600 dark:text-red-400">
              {activeKpiScope.concentrationPct}%
            </span>
            <span className="text-xs font-mono text-neutral-500">
              of refunds ({formatCurrency(activeKpiScope.scopeRefunds)})
            </span>
          </div>
          <div className="mt-1.5 text-[11px] text-neutral-600 dark:text-neutral-400">
            From {activeKpiScope.scopeHighRiskCount} high risk customer(s)
          </div>
        </div>

        <div className="p-4 bg-neutral-50/50 dark:bg-[#0B0F17]/40">
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            4. High Risk Refund Value
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold font-mono tabular-nums text-neutral-900 dark:text-white">
              {formatCurrency(activeKpiScope.scopeHighRiskRefund)}
            </span>
            <span className="text-xs text-neutral-500">refunded</span>
          </div>
          <div className="mt-1.5 text-[11px] text-neutral-600 dark:text-neutral-400">
            Checking {activeKpiScope.scopeHighRiskCount} high risk customer(s) reduces repeat COD losses
          </div>
        </div>
      </div>

      {/* Shared Address/Phone Alert Cards */}
      {kpiData.sharedClusters.length > 0 && (
        <div className="border-b border-neutral-200 dark:border-neutral-800 bg-amber-50/40 dark:bg-amber-950/15 px-5 py-4">
          <div className="text-xs font-semibold text-amber-900 dark:text-amber-300 mb-2">
            Detected Shared Addresses &amp; Phone Numbers ({kpiData.sharedClusters.length} match{kpiData.sharedClusters.length > 1 ? 'es' : ''})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {kpiData.sharedClusters.slice(0, 6).map((c) => (
              <div
                key={`${c.attributeType}_${c.value}`}
                className="border border-amber-300/80 dark:border-amber-800/70 bg-white dark:bg-[#111113] p-3 flex flex-col justify-between gap-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-mono text-neutral-500">
                      Shared {c.attributeType} · {postalLabel} {c.pincode}
                    </span>
                    <div className="font-mono font-semibold text-neutral-900 dark:text-white mt-0.5">
                      {c.attributeType === 'Phone Number'
                        ? maskPhone(c.value, piiMaskingEnabled)
                        : maskAddress(c.value, piiMaskingEnabled)}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-red-600 dark:text-red-400 shrink-0">
                    {c.accounts.length >= 3 ? `${c.accounts.length} Accounts (+20 pts)` : '2 Accounts'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-[11px]">
                  <div>
                    <span className="text-neutral-500">Customer IDs: </span>
                    <span className="font-mono font-semibold text-neutral-900 dark:text-white">
                      {c.accounts.join(', ')}
                    </span>
                  </div>
                  <div className="font-mono text-neutral-600 dark:text-neutral-400">
                    {c.totalOrders} orders ({formatCurrency(c.totalSpend)})
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Clear Account, Phone & Address Verification Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 text-neutral-500">
              <th className="py-2.5 px-4 font-medium">Customer ID</th>
              <th className="py-2.5 px-4 font-medium">Phone number</th>
              <th className="py-2.5 px-4 font-medium">Delivery address</th>
              <th className="py-2.5 px-4 font-medium">Address &amp; Phone Check</th>
              <th className="py-2.5 px-4 font-medium text-right">Return rate</th>
              <th className="py-2.5 px-4 font-medium text-right">Refund amount</th>
              <th className="py-2.5 px-4 font-medium text-right">Risk score</th>
              <th className="py-2.5 px-4 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {displayedAuditRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-neutral-500">
                  No shared addresses or phone numbers in the current file.
                </td>
              </tr>
            ) : (
              displayedAuditRows.map((row) => {
                const { customer: c } = row;
                const returnPct = Number((c.returnRate * 100).toFixed(1));
                const isSharedRing = row.maxSharedAccounts >= 3;
                const isSharedPair = row.maxSharedAccounts === 2;

                return (
                  <tr
                    key={c.customerId}
                    className="hover:bg-neutral-100/70 dark:hover:bg-neutral-800/40 transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono font-semibold text-neutral-900 dark:text-white">
                      {c.customerId}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-neutral-700 dark:text-neutral-300">
                      {maskPhone(row.primaryPhone, piiMaskingEnabled)}
                    </td>
                    <td className="py-2.5 px-4 text-neutral-700 dark:text-neutral-300 max-w-[220px] truncate">
                      {maskAddress(row.primaryAddr, piiMaskingEnabled)}
                    </td>
                    <td className="py-2.5 px-4">
                      {isSharedRing ? (
                        <span className="text-bad font-semibold">
                          Shared with {row.linkedPeers.join(', ')} ({row.maxSharedAccounts} accounts, +20 pts)
                        </span>
                      ) : isSharedPair ? (
                        <span className="text-warn font-medium">
                          Shared with {row.linkedPeers.join(', ')} (2 accounts)
                        </span>
                      ) : (
                        <span className="text-neutral-500">
                          Unique address &amp; phone (1 account)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2 w-32">
                        <div className="w-16 h-1.5 bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              returnPct >= 50
                                ? 'bg-[#C83E2B] dark:bg-red-500'
                                : returnPct > 0
                                ? 'bg-amber-600'
                                : 'bg-emerald-600'
                            }`}
                            style={{ width: `${Math.max(returnPct, 4)}%` }}
                          />
                        </div>
                        <span className="font-mono tabular-nums text-neutral-800 dark:text-neutral-200 w-12 text-right">
                          {c.returns}/{c.orders} ({returnPct}%)
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-neutral-900 dark:text-white">
                      {formatCurrency(c.refundValue)}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right font-semibold">
                      <span
                        className={
                          c.riskLevel === 'High'
                            ? 'text-bad'
                            : c.riskLevel === 'Medium'
                            ? 'text-warn'
                            : 'text-neutral-600 dark:text-neutral-400'
                        }
                      >
                        {c.riskScore}/100
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectCustomer(c)}
                        className="px-2.5 py-1 text-xs font-medium border border-neutral-300 dark:border-neutral-700 hover:border-neutral-900 dark:hover:border-neutral-200 text-neutral-900 dark:text-neutral-100 cursor-pointer whitespace-nowrap"
                      >
                        View details
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
