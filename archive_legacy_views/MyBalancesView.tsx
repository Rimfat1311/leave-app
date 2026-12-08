import React, { useEffect, useState } from 'react';
import { Clock, RefreshCw, Wallet } from 'lucide-react';
import { leaveService } from '../services/api';
import type { LeaveBalance } from '../types';

export const MyBalancesView: React.FC = () => {
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [loading, setLoading] = useState<boolean>(true);

  const loadBalances = async () => {
    setLoading(true);
    try {
      const data = await leaveService.getMyBalances(selectedYear);
      setBalances(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBalances();
  }, [selectedYear]);

  return (
    <div className="space-y-6">
      {/* Header with Year Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            My Leave Entitlements & Balances
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Real-time balance breakdown including reserved pending applications and used leave days.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
          >
            <option value={2025}>Year 2025</option>
            <option value={2026}>Year 2026</option>
            <option value={2027}>Year 2027</option>
          </select>

          <button
            onClick={loadBalances}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 text-sm">
          <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-red-600 border-t-transparent mb-2" />
          <p>Loading leave balances...</p>
        </div>
      ) : balances.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
          <Wallet className="h-10 w-10 text-slate-400 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-slate-800">No balance allocations found</h3>
          <p className="text-xs text-slate-500 mt-1">
            No leave balances have been allocated for year {selectedYear}. Please contact your HR Administrator.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {balances.map((b) => {
            const totalAllocated = Number(b.opening_balance) + Number(b.accrued_days) + Number(b.carry_forward_days);
            const usedPct = totalAllocated > 0 ? Math.min(100, Math.round((Number(b.used_days) / totalAllocated) * 100)) : 0;

            return (
              <div
                key={b.id}
                className="relative bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col justify-between hover:shadow-md transition"
              >
                {/* Top Decorative Gradient Accent */}
                <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

                <div className="p-6">
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="text-[11px] font-bold text-red-600 uppercase tracking-wider bg-red-50 border border-red-200/60 px-2 py-0.5 rounded">
                        {b.leave_type_code}
                      </span>
                      <h3 className="text-base font-bold text-slate-900 mt-2">
                        {b.leave_type_name}
                      </h3>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-extrabold text-red-600 leading-none">
                        {b.remaining_days}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-400 uppercase mt-1">
                        Days Remaining
                      </div>
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="mt-5">
                    <div className="flex justify-between text-xs font-semibold text-slate-600 mb-1.5">
                      <span>Utilization</span>
                      <span>{usedPct}% used</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-red-500 to-red-600 rounded-full transition-all duration-500"
                        style={{ width: `${usedPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Breakdown Table */}
                  <div className="mt-5 grid grid-cols-2 gap-2 text-xs border-t border-slate-100 pt-4">
                    <div className="flex justify-between py-1 border-b border-slate-50">
                      <span className="text-slate-500 font-medium">Opening:</span>
                      <span className="font-bold text-slate-800">{b.opening_balance}d</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-50">
                      <span className="text-slate-500 font-medium">Accrued:</span>
                      <span className="font-bold text-slate-800">{b.accrued_days}d</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-50">
                      <span className="text-slate-500 font-medium">Used:</span>
                      <span className="font-bold text-slate-800">{b.used_days}d</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-50">
                      <span className="text-amber-700 font-medium flex items-center gap-1">
                        <Clock className="h-3 w-3 text-amber-500" />
                        Pending:
                      </span>
                      <span className="font-bold text-amber-800">{b.pending_days}d</span>
                    </div>
                  </div>
                </div>

                <div className="bg-slate-50/80 px-6 py-2.5 border-t border-slate-100 text-[11px] font-medium text-slate-500 flex justify-between items-center">
                  <span>Year {b.year} Allocation</span>
                  <span>Carry-forward: {b.carry_forward_days}d</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
