import React, { useEffect, useState } from 'react';
import { Flag, Plus, RefreshCw, X } from 'lucide-react';
import { extractErrorMessage, leaveService } from '../../services/api';
import type { PublicHoliday } from '../../types';

interface AdminHolidaysTabProps {
  isAdmin: boolean;
  refreshTrigger: number;
  onStatusMsg: (msg: { type: 'error' | 'success'; text: string } | null) => void;
}

export const AdminHolidaysTab: React.FC<AdminHolidaysTabProps> = ({
  isAdmin,
  refreshTrigger,
  onStatusMsg,
}) => {
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const [isNewHolidayModal, setIsNewHolidayModal] = useState(false);
  const [holidayName, setHolidayName] = useState('');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayRecurring, setHolidayRecurring] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const loadHolidays = async () => {
    try {
      const data = await leaveService.getPublicHolidays();
      setHolidays(data);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    loadHolidays();
  }, [refreshTrigger]);

  const handleCreateHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    onStatusMsg(null);
    try {
      await leaveService.createPublicHoliday({
        name: holidayName,
        holiday_date: holidayDate,
        is_recurring: holidayRecurring,
      });
      onStatusMsg({
        type: 'success',
        text: `Public holiday "${holidayName}" added successfully!`,
      });
      setIsNewHolidayModal(false);
      setHolidayName('');
      setHolidayDate('');
      loadHolidays();
    } catch (err: any) {
      onStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to register public holiday.'),
      });
    }
  };

  const handleSyncHolidays = async () => {
    setSyncing(true);
    onStatusMsg(null);
    try {
      const res = await leaveService.triggerHolidaySync('NG');
      onStatusMsg({
        type: 'success',
        text: `Holiday sync finished (${res.total_holidays} total holidays; ${res.statutory_added} statutory added).`,
      });
      loadHolidays();
    } catch (err: any) {
      onStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to run holiday sync.'),
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
        <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900">Public & Company Holidays</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Official holiday calendar auto-excluded from business day calculation.
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleSyncHolidays}
                disabled={syncing}
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : 'Sync Holidays'}</span>
              </button>
              <button
                onClick={() => setIsNewHolidayModal(true)}
                className="flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-red-700 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Holiday</span>
              </button>
            </div>
          )}
        </div>

        <div className="divide-y divide-slate-100">
          {holidays.map((h) => (
            <div
              key={h.id}
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 rounded-xl bg-red-50 text-red-600 shrink-0">
                  <Flag className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900 break-words">{h.name}</h4>
                  <p className="text-xs text-slate-500">Date: {h.holiday_date}</p>
                </div>
              </div>
              <span className="self-start sm:self-auto shrink-0 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700">
                {h.is_recurring ? 'Annual Recurring' : 'One-Time'}
              </span>
            </div>
          ))}
        </div>
      </div>

      {isNewHolidayModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900">Add Public Holiday</h3>
                <button
                  onClick={() => setIsNewHolidayModal(false)}
                  className="rounded-lg p-1.5 text-slate-400"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <form onSubmit={handleCreateHoliday} className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Holiday Name</label>
                  <input
                    type="text"
                    required
                    value={holidayName}
                    onChange={(e) => setHolidayName(e.target.value)}
                    placeholder="e.g. Independence Day"
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Date</label>
                  <input
                    type="date"
                    required
                    value={holidayDate}
                    onChange={(e) => setHolidayDate(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2"
                  />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="holiday-recurring"
                    checked={holidayRecurring}
                    onChange={(e) => setHolidayRecurring(e.target.checked)}
                    className="rounded text-red-600"
                  />
                  <label htmlFor="holiday-recurring" className="text-slate-700 font-medium">
                    Annual Recurring Holiday
                  </label>
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsNewHolidayModal(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700"
                  >
                    Save Holiday
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
