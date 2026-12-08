import React, { useEffect, useState } from 'react';
import { Calendar as CalendarIcon, RefreshCw, Users } from 'lucide-react';
import { leaveService } from '../services/api';

export const TeamCalendarView: React.FC = () => {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [startDate, setStartDate] = useState('2026-11-01');
  const [endDate, setEndDate] = useState('2026-11-30');

  const loadCalendar = async () => {
    setLoading(true);
    try {
      const data = await leaveService.getTeamCalendar(startDate, endDate);
      setEvents(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCalendar();
  }, [startDate, endDate]);

  return (
    <div className="space-y-6">
      {/* Header & Date Range Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-6 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Users className="h-5 w-5 text-red-600" />
            Team Coverage & Leave Schedule
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Monitor staffing levels and overlap to prevent Customer Experience (CX) understaffing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
            />
            <span className="text-xs text-slate-600">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
            />
          </div>

          <button
            onClick={loadCalendar}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Update</span>
          </button>
        </div>
      </div>

      {/* Roster Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading schedule...</div>
        ) : events.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <CalendarIcon className="h-10 w-10 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-800">No scheduled leaves in this date window</p>
            <p className="text-xs text-slate-500 mt-1">Full customer support roster is currently active.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {events.map((ev, idx) => (
              <div key={idx} className="p-5 flex items-center justify-between hover:bg-slate-50">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                      {ev.status}
                    </span>
                    <span className="text-sm font-bold text-slate-900">
                      Employee ID: {ev.employee_id}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 flex items-center gap-3">
                    <span>
                      📅 {ev.start_date} to {ev.end_date}
                    </span>
                    <span>•</span>
                    <strong className="text-slate-800">{ev.days} working days</strong>
                  </div>
                </div>

                <div className="text-xs font-semibold text-slate-600">
                  {ev.status === 'ADMIN_APPROVED' ? (
                    <span className="text-emerald-700 font-bold">Authorized Absence</span>
                  ) : (
                    <span className="text-amber-700 font-bold">Pending Review</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
