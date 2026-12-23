import React, { useCallback, useEffect, useState } from 'react';
import { Download, Printer, Search } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatPhoneDisplay } from '../shared/phone';

const REPORT_TYPES = [
  { key: 'orders', label: 'Orders' },
  { key: 'measurements', label: 'Measurements' },
  { key: 'materials', label: 'Material Consumption' },
  { key: 'procurement', label: 'Procurement' },
  { key: 'production', label: 'Production' },
  { key: 'fitting', label: 'Fitting' },
  { key: 'payments', label: 'Customer Payments' },
  { key: 'outstanding', label: 'Outstanding Balances' },
  { key: 'expenses', label: 'Expenses' },
  { key: 'profit', label: 'Order Profit' },
];

export const ReportsView: React.FC = () => {
  const { getAuthHeaders } = useAuth();
  const [reportType, setReportType] = useState('orders');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{
    customers: Array<{
      id: number;
      customerCode?: string;
      name: string;
      primaryPhone: string;
      address: string;
    }>;
    orders: Array<{
      id: number;
      orderNumber: string;
      customerName: string;
      customerCode?: string;
      homeTag?: string;
      status: string;
    }>;
  } | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/reports/${reportType}`, { headers });
      const body = await res.json();
      if (res.ok) setRows(body.rows || []);
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders, reportType]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleGlobalSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/search?q=${encodeURIComponent(searchQuery)}`, { headers });
    if (res.ok) setSearchResults(await res.json());
  };

  const handleExportCsvExcel = () => {
    if (rows.length === 0) return;
    const keys = Object.keys(rows[0]).filter((k) => k !== 'customerPhotoUrl' && k !== 'calcSnapshotJson');
    const escapeCell = (val: unknown) => {
      const str = val === null || val === undefined ? '' : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };
    const csvLines = [
      keys.join(','),
      ...rows.map((r) => keys.map((k) => escapeCell(r[k])).join(',')),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nithyananda-${reportType}-report-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const columns =
    rows.length > 0
      ? Object.keys(rows[0])
          .filter((k) => k !== 'customerPhotoUrl' && k !== 'calcSnapshotJson' && k !== 'photoUrl')
          .slice(0, 8)
      : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">
            Reports, Search &amp; Exports
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Global customer/order search and exportable Excel CSV &amp; PDF operational reports.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={rows.length === 0}
            onClick={handleExportCsvExcel}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2 text-xs font-medium text-white hover:bg-[#047857] disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            <span>Export Excel (.csv)</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-4 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
          >
            <Printer className="h-4 w-4" />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {/* Global Search */}
      <form
        onSubmit={(e) => void handleGlobalSearch(e)}
        className="flex flex-wrap gap-2 rounded-xl border border-[#E4DFD5] bg-white p-4 print:hidden"
      >
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57534E]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Global search by Order #, Customer ID, Name, Phone, Home tag, or Address..."
            className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-[#065F46] px-4 py-2 text-xs font-medium text-white"
        >
          Search All Records
        </button>
      </form>

      {searchResults && (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-4 text-xs space-y-2 print:hidden">
          <p className="font-semibold text-[#1C1917]">
            Search Results ({searchResults.orders.length} orders · {searchResults.customers.length}{' '}
            customers)
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {searchResults.orders.map((o) => (
              <div key={`o-${o.id}`} className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-2.5">
                <span className="font-mono font-semibold text-[#065F46]">{o.orderNumber}</span>
                {o.customerCode ? (
                  <span className="ml-1.5 font-mono text-[11px] text-[#57534E]">
                    {o.customerCode}
                  </span>
                ) : null}{' '}
                · {o.customerName}
                {o.homeTag ? ` (${o.homeTag})` : ''} · {o.status.replace(/_/g, ' ')}
              </div>
            ))}
            {searchResults.customers.map((c) => (
              <div key={`c-${c.id}`} className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-2.5">
                <span className="font-mono font-semibold text-[#065F46]">
                  {c.customerCode || `#${c.id}`}
                </span>{' '}
                · {c.name} · {formatPhoneDisplay(c.primaryPhone)}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Report Category Tabs */}
      <div className="flex flex-wrap gap-1.5 print:hidden">
        {REPORT_TYPES.map((rt) => (
          <button
            key={rt.key}
            type="button"
            onClick={() => setReportType(rt.key)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              reportType === rt.key
                ? 'border-[#065F46] bg-[#065F46] text-white'
                : 'border-[#E4DFD5] bg-white text-[#1C1917] hover:bg-[#F2EFE9]'
            }`}
          >
            {rt.label}
          </button>
        ))}
      </div>

      {/* Report Data Table */}
      <div className="overflow-hidden rounded-xl border border-[#E4DFD5] bg-white">
        {loading ? (
          <div className="p-8 text-center text-sm text-[#57534E]">Generating report...</div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#57534E]">
            No records found for {REPORT_TYPES.find((r) => r.key === reportType)?.label}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4DFD5] bg-[#F2EFE9] font-semibold text-[#57534E]">
                  {columns.map((col) => (
                    <th key={col} className="px-3.5 py-2.5 capitalize">
                      {col.replace(/([A-Z])/g, ' $1')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DFD5]">
                {rows.map((row, i) => (
                  <tr key={i} className="hover:bg-[#FAF8F4]">
                    {columns.map((col) => (
                      <td key={col} className="px-3.5 py-2.5 font-mono text-[11px] tabular-nums">
                        {row[col] === null || row[col] === undefined ? '—' : String(row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
