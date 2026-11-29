import { MIN_PINCODE_SAMPLE, RiskAnalysisResult } from './riskEngine';

export interface DatasetAlertItem {
  id: string;
  ownerId: string;
  title: string;
  message: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  category: 'risk_spike' | 'rto_surge' | 'identity_cluster' | 'system';
  read: boolean;
  createdAt: string;
}

export function buildAlertsFromAnalysis(
  analysis: RiskAnalysisResult,
  formatCurrency: (val: number) => string,
  postalLabel = 'Pincode',
  rtoAlertThreshold = 20
): DatasetAlertItem[] {
  const alerts: DatasetAlertItem[] = [];
  const nowIso = new Date().toISOString();

  const topBuyer = analysis.customers[0];
  if (topBuyer && topBuyer.riskScore >= 25) {
    alerts.push({
      id: `local_buyer_${topBuyer.customerId}`,
      ownerId: 'demo',
      title: `Customer ${topBuyer.customerId} flagged (Score ${topBuyer.riskScore}/100)`,
      message: `${topBuyer.returns} returns across ${topBuyer.orders} orders (${(
        topBuyer.returnRate * 100
      ).toFixed(1)}% return rate) and ${topBuyer.refunds} refunds totaling ${formatCurrency(
        topBuyer.refundValue
      )}. Check customer before shipping next order.`,
      severity: topBuyer.riskLevel === 'High' ? 'high' : 'medium',
      category: 'risk_spike',
      read: false,
      createdAt: nowIso,
    });
  }

  const eligiblePincodes = analysis.pincodes.filter((p) => p.orders >= MIN_PINCODE_SAMPLE);
  const rtoPincodes = eligiblePincodes.filter(
    (p) => p.rtoOrders > 0 && p.rtoRate * 100 >= rtoAlertThreshold
  );
  if (rtoPincodes.length > 0) {
    const topPins = rtoPincodes.slice(0, 4).map((p) => p.pincode);
    const totalRefused = rtoPincodes.reduce((s, p) => s + p.rtoOrders, 0);
    alerts.push({
      id: `local_rto_${topPins.join('_')}`,
      ownerId: 'demo',
      title: `High RTO in ${postalLabel.toLowerCase()}s ${topPins.join(', ')}`,
      message: `${totalRefused} RTO orders recorded across ${rtoPincodes.length} area(s) above the ${rtoAlertThreshold}% limit.`,
      severity: 'medium',
      category: 'rto_surge',
      read: false,
      createdAt: nowIso,
    });
  } else if (analysis.summary.rtoOrders > 0 && eligiblePincodes.length > 0) {
    const activeRtoPins = eligiblePincodes.filter((p) => p.rtoOrders > 0);
    const topPins = activeRtoPins.slice(0, 4).map((p) => p.pincode);
    alerts.push({
      id: `local_rto_${topPins.join('_')}`,
      ownerId: 'demo',
      title: `RTO orders in ${postalLabel.toLowerCase()}s ${topPins.join(', ')}`,
      message: `${analysis.summary.rtoOrders} RTO orders recorded across ${activeRtoPins.length} delivery area(s).`,
      severity: 'medium',
      category: 'rto_surge',
      read: false,
      createdAt: nowIso,
    });
  }

  return alerts;
}
