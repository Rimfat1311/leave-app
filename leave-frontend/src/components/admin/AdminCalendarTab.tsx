import React, { useEffect, useState } from 'react';
import { Calendar, Users } from 'lucide-react';
import { leaveService } from '../../services/api';
import type { Employee } from '../../types';

interface AdminCalendarTabProps {
  refreshTrigger: number;
}

export const AdminCalendarTab: React.FC<AdminCalendarTabProps> = ({ refreshTrigger }) => {
  const today = new Date();
  const defaultStart = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().split('T')[0];
  const defaultEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().split('T')[0];

  const [loading, setLoading] = useState(false);
  const [calendarEvents, setCalendarEvents] = useState<any[]>([]);
  const [employeesById, setEmployeesById] = useState<Record<string, Employee>>({});
  const [calStartDate, setCalStartDate] = useState(defaultStart);
  const [calEndDate, setCalEndDate] = useState(defaultEnd);

  useEffect(() => {
    const loadCalendar = async () => {
      setLoading(true);
      try {
        const [data, emps] = await Promise.all([
          leaveService.getTeamCalendar(calStartDate, calEndDate),
          leaveService.getEmployees().catch(() => []),
        ]);
        setCalendarEvents(data);
        const map: Record<string, Employee> = {};
        emps.forEach((e) => {
          map[e.id] = e;
        });
        setEmployeesById(map);
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    };
    loadCalendar();
  }, [calStartDate, calEndDate, refreshTrigger]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-6 shadow-sm">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Users className="h-5 w-5 text-red-600 shrink-0" />
            Team Coverage & Leave Schedule
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Monitor customer experience staffing levels and detect overlapping leave requests.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={calStartDate}
            onChange={(e) => setCalStartDate(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
          />
          <span className="text-xs text-slate-500">to</span>
          <input
            type="date"
            value={calEndDate}
            onChange={(e) => setCalEndDate(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
          />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading schedule...</div>
        ) : calendarEvents.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <Calendar className="h-10 w-10 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-800">No scheduled leaves in this date window</p>
            <p className="text-xs text-slate-500 mt-1">Full team support presence active.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {calendarEvents.map((ev, idx) => {
              const emp = employeesById[ev.employee_id];
              const empName = emp
                ? `${emp.first_name} ${emp.last_name} (${emp.employee_code})`
                : `Employee: ${ev.employee_id}`;
              return (
                <div
                  key={idx}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200 shrink-0">
                        {ev.status}
                      </span>
                      <span className="text-sm font-bold text-slate-900 break-words">{empName}</span>
                    </div>
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 sm:gap-3">
                      <span>📅 {ev.start_date} to {ev.end_date}</span>
                      <span>•</span>
                      <strong className="text-slate-800">{ev.days} working days</strong>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
