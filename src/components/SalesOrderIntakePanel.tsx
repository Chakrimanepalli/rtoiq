import React, { useState, useRef, useEffect } from 'react';
import { Upload, Plus, Trash2, X, FileSpreadsheet } from 'lucide-react';
import { NormalizedOrder } from '../utils/riskEngine';
import { parseQuickPastedOrders } from '../utils/salesMetrics';

export interface SingleOrderDraft {
  orderId: string;
  orderDate: string;
  customerId: string;
  phone: string;
  address: string;
  pincode: string;
  paymentMode: string;
  orderValue: string;
  orderStatus: string;
  returnFlag: boolean;
  refundFlag: boolean;
  returnReason: string;
}

interface QuickGridRow {
  id: string;
  orderId: string;
  orderDate: string;
  customerId: string;
  phone: string;
  address: string;
  pincode: string;
  paymentMode: 'PREPAID' | 'COD';
  orderValue: string;
  orderStatus: 'Delivered' | 'Returned' | 'RTO' | 'Cancelled';
}

interface Props {
  isModal?: boolean;
  postalLabel: string;
  currencySymbol: string;
  currencyCode: string;
  nextOrderIdSuggestion: string;
  onAddSingleOrder: (draft: SingleOrderDraft) => Promise<void> | void;
  onAddBatchOrders: (orders: NormalizedOrder[], sourceLabel: string) => void;
  onTriggerFileUpload: () => void;
  /** Return false to stop the file picker opening (e.g. visitor is not signed in). */
  onBeforeFilePick?: () => boolean;
  onProcessDroppedFile: (file: File) => void;
  onDownloadSampleCsv: () => void;
  onLoad10kBenchmark: () => void;
  onLoadMessyDemoCsv?: () => void;
  onClose?: () => void;
}

type IntakeMode = 'single' | 'sheet' | 'upload';

const RETURN_REASONS = [
  'Size issue',
  'Changed mind',
  'Damaged item',
  'Quality mismatch',
  'Wrong item sent',
  'Late delivery',
];

export const SalesOrderIntakePanel: React.FC<Props> = ({
  isModal = false,
  postalLabel,
  currencySymbol,
  currencyCode,
  nextOrderIdSuggestion,
  onAddSingleOrder,
  onAddBatchOrders,
  onTriggerFileUpload,
  onBeforeFilePick,
  onProcessDroppedFile,
  onDownloadSampleCsv,
  onLoad10kBenchmark,
  onLoadMessyDemoCsv,
  onClose,
}) => {
  const [mode, setMode] = useState<IntakeMode>('single');
  const [isDragging, setIsDragging] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const todayStr = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    if (!isModal || !onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModal, onClose]);

  const [singleForm, setSingleForm] = useState<SingleOrderDraft>({
    orderId: nextOrderIdSuggestion,
    orderDate: todayStr,
    customerId: 'CUST-NEW-01',
    phone: '9876543210',
    address: '24 MG Road, Indiranagar',
    pincode: '560038',
    paymentMode: 'PREPAID',
    orderValue: '2499',
    orderStatus: 'Delivered',
    returnFlag: false,
    refundFlag: false,
    returnReason: '',
  });

  const [gridRows, setGridRows] = useState<QuickGridRow[]>([
    {
      id: 'row_1',
      orderId: nextOrderIdSuggestion,
      orderDate: todayStr,
      customerId: 'BUYER-101',
      phone: '9820112233',
      address: '14 Park Street',
      pincode: '400001',
      paymentMode: 'PREPAID',
      orderValue: '1850',
      orderStatus: 'Delivered',
    },
    {
      id: 'row_2',
      orderId: `ORD${String(Number(nextOrderIdSuggestion.replace(/\D/g, '') || 70) + 1).padStart(4, '0')}`,
      orderDate: todayStr,
      customerId: 'BUYER-102',
      phone: '9820445566',
      address: '9 Linking Road',
      pincode: '110001',
      paymentMode: 'COD',
      orderValue: '3200',
      orderStatus: 'Delivered',
    },
  ]);

  const [pasteBoxText, setPasteBoxText] = useState('');
  const dropInputRef = useRef<HTMLInputElement | null>(null);

  const handleSingleStatusChange = (status: string) => {
    const isRet = status === 'Returned';
    setSingleForm((prev) => ({
      ...prev,
      orderStatus: status,
      returnFlag: isRet ? true : status === 'Delivered' ? false : prev.returnFlag,
      refundFlag: isRet ? true : status === 'RTO' || status === 'Delivered' ? false : prev.refundFlag,
      returnReason: isRet && !prev.returnReason ? 'Size issue' : isRet ? prev.returnReason : '',
    }));
  };

  const handleSubmitSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const numericVal = Number(singleForm.orderValue);
    if (!Number.isFinite(numericVal) || numericVal <= 0) {
      setErrorMsg('Enter an order value greater than 0.');
      return;
    }
    await onAddSingleOrder(singleForm);
    const nextNum = Number(singleForm.orderId.replace(/\D/g, '') || 70) + 1;
    const nextSuggested = `ORD${String(nextNum).padStart(4, '0')}`;
    setFeedbackMsg(`Added order ${singleForm.orderId} to the live sales ledger.`);
    setSingleForm((prev) => ({
      ...prev,
      orderId: nextSuggested,
    }));
  };

  const handleAddGridRow = () => {
    const last = gridRows[gridRows.length - 1];
    const baseNum = Number((last?.orderId || nextOrderIdSuggestion).replace(/\D/g, '') || 70) + 1;
    setGridRows((prev) => [
      ...prev,
      {
        id: `row_${Date.now()}_${prev.length}`,
        orderId: `ORD${String(baseNum).padStart(4, '0')}`,
        orderDate: todayStr,
        customerId: `BUYER-${101 + prev.length}`,
        phone: '9800000000',
        address: '10 Main Avenue',
        pincode: '560001',
        paymentMode: 'PREPAID',
        orderValue: '1499',
        orderStatus: 'Delivered',
      },
    ]);
  };

  const handleSubmitSheetAndPaste = () => {
    setErrorMsg(null);
    setFeedbackMsg(null);

    const collected: NormalizedOrder[] = [];
    if (pasteBoxText.trim()) {
      const parsed = parseQuickPastedOrders(pasteBoxText);
      if (parsed.error && parsed.orders.length === 0) {
        setErrorMsg(parsed.error);
        return;
      }
      for (const ord of parsed.orders) {
        collected.push(ord);
      }
    } else {
      for (const r of gridRows) {
        const val = Number(r.orderValue);
        if (!r.orderId.trim() || !Number.isFinite(val) || val <= 0) continue;
        collected.push({
          orderId: r.orderId.trim(),
          orderDate: r.orderDate || todayStr,
          customerId: r.customerId.trim(),
          phone: r.phone.replace(/\D/g, '').slice(-10),
          address: r.address.trim().toLowerCase(),
          pincode: r.pincode.trim(),
          paymentMode: r.paymentMode,
          orderValue: val,
          orderStatus: r.orderStatus,
          returnFlag: r.orderStatus === 'Returned',
          refundFlag: r.orderStatus === 'Returned',
          returnReason: r.orderStatus === 'Returned' ? 'Size issue' : '',
        });
      }
    }

    if (collected.length === 0) {
      setErrorMsg('Add at least one valid order row with a positive order value.');
      return;
    }

    onAddBatchOrders(collected, pasteBoxText.trim() ? 'Pasted Order Rows' : 'Quick Order Sheet');
    setFeedbackMsg(`Added ${collected.length} order(s) directly to your sales dashboard.`);
    setPasteBoxText('');
    if (onClose && isModal) {
      onClose();
    }
  };

  const openDropFilePicker = () => {
    if (onBeforeFilePick && !onBeforeFilePick()) return;
    dropInputRef.current?.click();
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onProcessDroppedFile(file);
      if (onClose && isModal) onClose();
    }
  };

  return (
    <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden shadow-sm">
      <input
        ref={dropInputRef}
        type="file"
        accept=".csv,text/csv"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            onProcessDroppedFile(f);
            if (onClose && isModal) onClose();
          }
          if (dropInputRef.current) dropInputRef.current.value = '';
        }}
        className="hidden"
      />

      {/* Panel Header */}
      <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-white font-display">
            Add orders or upload CSV
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            Enter single orders, paste Excel rows, or upload a CSV file up to 9,999,999 rows to update your store dashboard.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-0.5 text-xs">
            {(
              [
                { id: 'single', label: 'Single order' },
                { id: 'sheet', label: 'Paste Excel rows' },
                { id: 'upload', label: 'Upload CSV file' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setErrorMsg(null);
                  setFeedbackMsg(null);
                }}
                className={`px-3 py-1.5 font-medium cursor-pointer whitespace-nowrap transition-colors min-h-[36px] ${
                  mode === tab.id
                    ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {isModal && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close order intake studio"
              className="p-2 text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Feedback Strips */}
      {errorMsg && (
        <div className="px-5 py-2.5 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="underline font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
      {feedbackMsg && (
        <div className="px-5 py-2.5 bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
          <span>{feedbackMsg}</span>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            className="underline font-medium cursor-pointer"
          >
            Close
          </button>
        </div>
      )}

      {/* MODE 1: QUICK SINGLE ORDER COMPOSER */}
      {mode === 'single' && (
        <form onSubmit={handleSubmitSingle} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label htmlFor="intake-field-1" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                Order ID
              </label>
              <input
                id="intake-field-1"
                name="intake-field-1"
                autoComplete="off"
                type="text"
                required
                value={singleForm.orderId}
                onChange={(e) => setSingleForm({ ...singleForm, orderId: e.target.value })}
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono text-neutral-900 dark:text-white focus:border-neutral-900 dark:focus:border-neutral-300"
              />
            </div>

            <div>
              <label htmlFor="intake-field-2" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                Order date
              </label>
              <input
                id="intake-field-2"
                name="intake-field-2"
                autoComplete="off"
                type="date"
                required
                value={singleForm.orderDate}
                onChange={(e) => setSingleForm({ ...singleForm, orderDate: e.target.value })}
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono text-neutral-900 dark:text-white focus:border-neutral-900 dark:focus:border-neutral-300"
              />
            </div>

            <div>
              <label htmlFor="intake-field-3" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                Customer ID
              </label>
              <input
                id="intake-field-3"
                name="intake-field-3"
                autoComplete="off"
                type="text"
                required
                value={singleForm.customerId}
                onChange={(e) => setSingleForm({ ...singleForm, customerId: e.target.value })}
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono text-neutral-900 dark:text-white focus:border-neutral-900 dark:focus:border-neutral-300"
              />
            </div>

            <div>
              <label htmlFor="intake-field-4" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                Phone number
              </label>
              <input
                id="intake-field-4"
                name="intake-field-4"
                autoComplete="off"
                type="text"
                value={singleForm.phone}
                onChange={(e) => setSingleForm({ ...singleForm, phone: e.target.value })}
                inputMode="tel"
                placeholder="e.g. 9876543210…"
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono text-neutral-900 dark:text-white focus:border-neutral-900 dark:focus:border-neutral-300"
              />
            </div>

            <div>
              <label htmlFor="intake-field-5" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {postalLabel} (6 digits)
              </label>
              <input
                id="intake-field-5"
                name="intake-field-5"
                autoComplete="off"
                type="text"
                required
                value={singleForm.pincode}
                onChange={(e) => setSingleForm({ ...singleForm, pincode: e.target.value })}
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono text-neutral-900 dark:text-white focus:border-neutral-900 dark:focus:border-neutral-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="lg:col-span-2">
              <label htmlFor="intake-field-6" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                Shipping street address
              </label>
              <input
                id="intake-field-6"
                name="intake-field-6"
                autoComplete="off"
                type="text"
                value={singleForm.address}
                onChange={(e) => setSingleForm({ ...singleForm, address: e.target.value })}
                placeholder="Street, sector, city…"
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs text-neutral-900 dark:text-white focus:border-neutral-900 dark:focus:border-neutral-300"
              />
            </div>

            <div>
              <label htmlFor="intake-field-7" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                Order Value ({currencyCode} {currencySymbol.trim()})
              </label>
              <input
                id="intake-field-7"
                name="intake-field-7"
                autoComplete="off"
                type="number"
                required
                min={1}
                step="any"
                value={singleForm.orderValue}
                onChange={(e) => setSingleForm({ ...singleForm, orderValue: e.target.value })}
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono text-neutral-900 dark:text-white focus:border-neutral-900 dark:focus:border-neutral-300"
              />
            </div>

            <div>
              <label htmlFor="intake-field-8" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                Payment mode
              </label>
              <select
                id="intake-field-8"
                name="intake-field-8"
                autoComplete="off"
                value={singleForm.paymentMode}
                onChange={(e) => setSingleForm({ ...singleForm, paymentMode: e.target.value })}
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-medium text-neutral-900 dark:text-white cursor-pointer"
              >
                <option value="PREPAID">Prepaid (UPI or card)</option>
                <option value="COD">COD (cash on delivery)</option>
              </select>
            </div>

            <div>
              <label htmlFor="intake-field-9" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                Order status
              </label>
              <select
                id="intake-field-9"
                name="intake-field-9"
                autoComplete="off"
                value={singleForm.orderStatus}
                onChange={(e) => handleSingleStatusChange(e.target.value)}
                className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-medium text-neutral-900 dark:text-white cursor-pointer"
              >
                <option value="Delivered">Delivered</option>
                <option value="Returned">Returned</option>
                <option value="RTO">Refused / RTO</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-neutral-200 dark:border-neutral-800">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={singleForm.returnFlag}
                  onChange={(e) =>
                    setSingleForm({ ...singleForm, returnFlag: e.target.checked })
                  }
                  className="accent-neutral-900 dark:accent-neutral-100"
                />
                <span>Returned by customer</span>
              </label>

              <label className="inline-flex items-center gap-2 text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={singleForm.refundFlag}
                  onChange={(e) =>
                    setSingleForm({ ...singleForm, refundFlag: e.target.checked })
                  }
                  className="accent-neutral-900 dark:accent-neutral-100"
                />
                <span>Refund issued</span>
              </label>

              {(singleForm.returnFlag || singleForm.orderStatus === 'Returned') && (
                <select
                  aria-label="Return reason"
                  value={singleForm.returnReason}
                  onChange={(e) =>
                    setSingleForm({ ...singleForm, returnReason: e.target.value })
                  }
                  className="border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-2.5 py-1 text-xs text-neutral-900 dark:text-white"
                >
                  {RETURN_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      Reason: {reason}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add order to sales dashboard</span>
            </button>
          </div>
        </form>
      )}

      {/* MODE 2: MULTI-ROW SPREADSHEET GRID & DIRECT PASTE */}
      {mode === 'sheet' && (
        <div className="p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <span className="text-neutral-600 dark:text-neutral-400">
              Type orders directly in the grid below, or paste CSV / Excel rows into the quick-paste box.
            </span>
            <button
              type="button"
              onClick={handleAddGridRow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-neutral-300 dark:border-neutral-700 hover:border-neutral-900 dark:hover:border-neutral-300 text-neutral-900 dark:text-white cursor-pointer whitespace-nowrap self-start"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add another row</span>
            </button>
          </div>

          <div className="border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0B0F17] text-neutral-500">
                  <th className="py-2 px-2.5 font-medium">Order ID</th>
                  <th className="py-2 px-2.5 font-medium">Date</th>
                  <th className="py-2 px-2.5 font-medium">Buyer ID</th>
                  <th className="py-2 px-2.5 font-medium">Phone</th>
                  <th className="py-2 px-2.5 font-medium">{postalLabel}</th>
                  <th className="py-2 px-2.5 font-medium">Pay mode</th>
                  <th className="py-2 px-2.5 font-medium">Value ({currencyCode})</th>
                  <th className="py-2 px-2.5 font-medium">Status</th>
                  <th className="py-2 px-2.5 font-medium text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {gridRows.map((row, idx) => (
                  <tr key={row.id}>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.orderId}
                        onChange={(e) => {
                          const next = [...gridRows];
                          next[idx] = { ...row, orderId: e.target.value };
                          setGridRows(next);
                        }}
                        className="w-24 border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0F17] px-2 py-1 font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="date"
                        value={row.orderDate}
                        onChange={(e) => {
                          const next = [...gridRows];
                          next[idx] = { ...row, orderDate: e.target.value };
                          setGridRows(next);
                        }}
                        className="border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0F17] px-2 py-1 font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.customerId}
                        onChange={(e) => {
                          const next = [...gridRows];
                          next[idx] = { ...row, customerId: e.target.value };
                          setGridRows(next);
                        }}
                        className="w-24 border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0F17] px-2 py-1 font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.phone}
                        onChange={(e) => {
                          const next = [...gridRows];
                          next[idx] = { ...row, phone: e.target.value };
                          setGridRows(next);
                        }}
                        className="w-28 border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0F17] px-2 py-1 font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="text"
                        value={row.pincode}
                        onChange={(e) => {
                          const next = [...gridRows];
                          next[idx] = { ...row, pincode: e.target.value };
                          setGridRows(next);
                        }}
                        className="w-20 border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0F17] px-2 py-1 font-mono"
                      />
                    </td>
                    <td className="p-1.5">
                      <select
                        value={row.paymentMode}
                        onChange={(e) => {
                          const next = [...gridRows];
                          next[idx] = {
                            ...row,
                            paymentMode: e.target.value as 'PREPAID' | 'COD',
                          };
                          setGridRows(next);
                        }}
                        className="border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0F17] px-2 py-1"
                      >
                        <option value="PREPAID">PREPAID</option>
                        <option value="COD">COD</option>
                      </select>
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        min={1}
                        value={row.orderValue}
                        onChange={(e) => {
                          const next = [...gridRows];
                          next[idx] = { ...row, orderValue: e.target.value };
                          setGridRows(next);
                        }}
                        className="w-24 border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0F17] px-2 py-1 font-mono text-right"
                      />
                    </td>
                    <td className="p-1.5">
                      <select
                        value={row.orderStatus}
                        onChange={(e) => {
                          const next = [...gridRows];
                          next[idx] = {
                            ...row,
                            orderStatus: e.target.value as QuickGridRow['orderStatus'],
                          };
                          setGridRows(next);
                        }}
                        className="border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0B0F17] px-2 py-1"
                      >
                        <option value="Delivered">Delivered</option>
                        <option value="Returned">Returned</option>
                        <option value="RTO">RTO</option>
                        <option value="Cancelled">Cancelled</option>
                      </select>
                    </td>
                    <td className="p-1.5 text-right">
                      <button
                        type="button"
                        disabled={gridRows.length <= 1}
                        onClick={() => setGridRows((prev) => prev.filter((x) => x.id !== row.id))}
                        aria-label="Remove row"
                        className="p-1 text-neutral-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
              Or paste raw CSV, Excel, or Google Sheets lines directly (optional; overrides the grid above when filled)
            </label>
            <textarea
              rows={3}
              value={pasteBoxText}
              onChange={(e) => setPasteBoxText(e.target.value)}
              placeholder="ORD0101,2026-11-16,CUST10,9876543210,12 MG Road,560001,PREPAID,1999,Delivered,no,no,"
              className="w-full border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono text-neutral-900 dark:text-white focus:border-neutral-900"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleSubmitSheetAndPaste}
              className="px-5 py-2.5 text-xs font-semibold text-white bg-neutral-900 hover:bg-neutral-800 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-white cursor-pointer whitespace-nowrap min-h-[40px]"
            >
              Add {pasteBoxText.trim() ? 'Pasted Orders' : `${gridRows.length} Order Row(s)`} to Sales Dashboard
            </button>
          </div>
        </div>
      )}

      {/* MODE 3: DRAG & DROP CSV UPLOAD STUDIO */}
      {mode === 'upload' && (
        <div className="p-5 space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={openDropFilePicker}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') openDropFilePicker();
            }}
            className={`border border-dashed p-8 text-center transition-colors cursor-pointer ${
              isDragging
                ? 'border-neutral-900 dark:border-white bg-neutral-100 dark:bg-neutral-900/60'
                : 'border-neutral-300 dark:border-neutral-700 bg-neutral-50/70 dark:bg-[#0B0F17]/60 hover:border-neutral-500'
            }`}
          >
            <div className="flex flex-col items-center gap-2">
              <div className="w-10 h-10 border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] flex items-center justify-center">
                <Upload className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
              </div>
              <div className="text-sm font-semibold text-neutral-900 dark:text-white font-display">
                Drop your Shopify, WooCommerce, or Custom Orders CSV here
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-lg">
                Supports up to 9,999,999 rows per upload. Validated locally in your browser (deduplication, date format selection, currency cleaning, and unknown status mapping before applying).
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTriggerFileUpload();
                }}
                className="mt-2 px-4 py-2 text-xs font-semibold text-white bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-950 cursor-pointer"
              >
                Choose CSV file from computer
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs">
            <div className="text-neutral-500 dark:text-neutral-400 font-mono text-[11px]">
              Required columns: order_id, order_date, customer_id, pincode, payment_mode, order_value, order_status
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onLoadMessyDemoCsv && (
                <button
                  type="button"
                  onClick={onLoadMessyDemoCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-emerald-600/40 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Try messy CSV auto-clean demo</span>
                </button>
              )}
              <button
                type="button"
                onClick={onDownloadSampleCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-neutral-900 dark:text-white hover:border-neutral-900 dark:hover:border-white cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Download sample CSV</span>
              </button>
              <button
                type="button"
                onClick={onLoad10kBenchmark}
                className="px-3 py-1.5 font-medium rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-neutral-900 dark:text-white hover:border-neutral-900 dark:hover:border-white cursor-pointer whitespace-nowrap"
              >
                Load 10,000-order dataset
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
