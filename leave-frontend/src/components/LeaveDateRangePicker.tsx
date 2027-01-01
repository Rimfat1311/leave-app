import React, { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react';
import type { PublicHoliday } from '../types';

interface LeaveDateRangePickerProps {
  startDate: string;
  endDate: string;
  holidays: PublicHoliday[];
  onChangeRange: (start: string, end: string) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function isWeekend(d: Date): boolean {
  const day = d.getDay();
  return day === 0 || day === 6;
}

export function getNextWorkingDay(fromDate: Date, holidaySet: Set<string>): Date {
  const cur = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  cur.setDate(cur.getDate() + 1);
  while (isWeekend(cur) || holidaySet.has(toIsoDate(cur))) {
    cur.setDate(cur.getDate() + 1);
  }
  return cur;
}

function addWorkingDays(start: Date, workingDaysCount: number, holidaySet: Set<string>): string {
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  let counted = 0;
  while (counted < workingDaysCount) {
    if (!isWeekend(cur) && !holidaySet.has(toIsoDate(cur))) {
      counted += 1;
      if (counted === workingDaysCount) break;
    }
    cur.setDate(cur.getDate() + 1);
  }
  return toIsoDate(cur);
}

export const LeaveDateRangePicker: React.FC<LeaveDateRangePickerProps> = ({
  startDate,
  endDate,
  holidays,
  onChangeRange,
}) => {
  const [todayIso] = useState<string>(() => toIsoDate(new Date()));
  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>(() => {
    const base = startDate ? parseIsoDate(startDate) : new Date();
    return { year: base.getFullYear(), month: base.getMonth() };
  });
  const [awaitingEnd, setAwaitingEnd] = useState<boolean>(false);
  const [showCalendar, setShowCalendar] = useState<boolean>(true);

  const holidayMap = useMemo(() => {
    const map = new Map<string, string>();
    holidays.forEach((h) => {
      if (h.holiday_date) map.set(h.holiday_date, h.name);
    });
    return map;
  }, [holidays]);

  const holidaySet = useMemo(() => new Set(holidayMap.keys()), [holidayMap]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewMonth.year, viewMonth.month, 1);
    const daysInMonth = new Date(viewMonth.year, viewMonth.month + 1, 0).getDate();
    // Monday-first offset (0 = Mon ... 6 = Sun)
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const cells: Array<{ iso: string; day: number; weekend: boolean; holidayName?: string } | null> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      const dt = new Date(viewMonth.year, viewMonth.month, d);
      const iso = toIsoDate(dt);
      cells.push({
        iso,
        day: d,
        weekend: isWeekend(dt),
        holidayName: holidayMap.get(iso),
      });
    }
    return cells;
  }, [viewMonth, holidayMap]);

  const handleDayClick = (iso: string) => {
    if (!awaitingEnd || !startDate) {
      onChangeRange(iso, iso);
      setAwaitingEnd(true);
      return;
    }
    if (iso < startDate) {
      onChangeRange(iso, startDate);
    } else {
      onChangeRange(startDate, iso);
    }
    setAwaitingEnd(false);
  };

  const applyWorkingDaysPreset = (days: number) => {
    const base = startDate ? parseIsoDate(startDate) : getNextWorkingDay(new Date(), holidaySet);
    const adjustedStart = (!isWeekend(base) && !holidaySet.has(toIsoDate(base)))
      ? base
      : getNextWorkingDay(base, holidaySet);
    const startIso = toIsoDate(adjustedStart);
    const endIso = addWorkingDays(adjustedStart, days, holidaySet);
    onChangeRange(startIso, endIso);
    setViewMonth({ year: adjustedStart.getFullYear(), month: adjustedStart.getMonth() });
    setAwaitingEnd(false);
  };

  const applyNextWeekPreset = () => {
    const now = new Date();
    const daysUntilNextMon = ((8 - now.getDay()) % 7) || 7;
    const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilNextMon);
    const fri = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 4);
    onChangeRange(toIsoDate(mon), toIsoDate(fri));
    setViewMonth({ year: mon.getFullYear(), month: mon.getMonth() });
    setAwaitingEnd(false);
  };

  const shiftMonth = (delta: number) => {
    setViewMonth((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const handleStartInputChange = (val: string) => {
    if (val) {
      const parsed = parseIsoDate(val);
      setViewMonth({ year: parsed.getFullYear(), month: parsed.getMonth() });
    }
    const nextEnd = endDate && val && endDate < val ? val : endDate;
    onChangeRange(val, nextEnd);
    setAwaitingEnd(false);
  };

  const handleEndInputChange = (val: string) => {
    onChangeRange(startDate, val);
    setAwaitingEnd(false);
  };

  return (
    <div className="space-y-3">
      {/* Quick Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-1">
            <Sparkles className="h-3.5 w-3.5 text-red-500" />
            Quick Pick:
          </span>
          {[
            { label: '1 Day', days: 1 },
            { label: '3 Days', days: 3 },
            { label: '5 Days (1 Wk)', days: 5 },
          ].map((preset) => (
            <button
              key={preset.days}
              type="button"
              onClick={() => applyWorkingDaysPreset(preset.days)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 transition"
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            onClick={applyNextWeekPreset}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 transition"
          >
            Next Mon–Fri
          </button>
          {(startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                onChangeRange('', '');
                setAwaitingEnd(false);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 transition"
            >
              <X className="h-3 w-3" />
              Clear
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowCalendar((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 transition"
        >
          <Calendar className="h-3.5 w-3.5 text-red-600" />
          {showCalendar ? 'Hide Calendar' : 'Visual Calendar'}
        </button>
      </div>

      {/* Synchronized Accessible Date Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="apply-start-date"
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
          >
            Start Date *
          </label>
          <input
            id="apply-start-date"
            type="date"
            required
            value={startDate}
            onChange={(e) => handleStartInputChange(e.target.value)}
            className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2.5 px-3.5 text-sm text-slate-900 focus:border-red-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 transition"
          />
        </div>

        <div>
          <label
            htmlFor="apply-end-date"
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
          >
            End Date *
          </label>
          <input
            id="apply-end-date"
            type="date"
            required
            min={startDate || undefined}
            value={endDate}
            onChange={(e) => handleEndInputChange(e.target.value)}
            className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2.5 px-3.5 text-sm text-slate-900 focus:border-red-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 transition"
          />
        </div>
      </div>

      {/* Interactive Two-Click Visual Range Calendar */}
      {showCalendar && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => shiftMonth(-1)}
                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 transition"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-bold text-slate-800 min-w-[140px] text-center">
                {MONTHS[viewMonth.month]} {viewMonth.year}
              </span>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => shiftMonth(1)}
                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 transition"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <span className="text-[11px] font-medium text-slate-500">
              {awaitingEnd
                ? 'Click an end date to complete range'
                : 'Click any date to start selecting'}
            </span>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS.map((wd) => (
              <div key={wd} className="py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {wd}
              </div>
            ))}

            {calendarCells.map((cell, idx) => {
              if (!cell) {
                return <div key={`empty-${idx}`} className="h-9" />;
              }

              const isStart = startDate === cell.iso;
              const isEnd = endDate === cell.iso;
              const inRange = Boolean(startDate && endDate && cell.iso > startDate && cell.iso < endDate);
              const isToday = cell.iso === todayIso;

              let cellClasses =
                'relative h-9 w-full rounded-lg text-xs font-medium flex items-center justify-center transition ';

              if (isStart || isEnd) {
                cellClasses += 'bg-red-600 text-white font-bold shadow-sm hover:bg-red-700 ';
              } else if (inRange) {
                cellClasses += cell.weekend || cell.holidayName
                  ? 'bg-red-50/60 text-red-400 hover:bg-red-100 '
                  : 'bg-red-100/80 text-red-900 font-semibold hover:bg-red-200/70 ';
              } else if (cell.holidayName) {
                cellClasses += 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 ';
              } else if (cell.weekend) {
                cellClasses += 'bg-slate-100/70 text-slate-400 hover:bg-slate-200/60 ';
              } else {
                cellClasses += 'bg-white text-slate-700 border border-slate-100 hover:border-red-300 hover:bg-red-50/40 ';
              }

              if (isToday && !isStart && !isEnd) {
                cellClasses += 'ring-1 ring-slate-400 ';
              }

              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => handleDayClick(cell.iso)}
                  title={cell.holidayName ? `${cell.holidayName} (Public Holiday — excluded)` : cell.weekend ? 'Weekend (excluded)' : cell.iso}
                  className={cellClasses}
                >
                  <span>{cell.day}</span>
                  {cell.holidayName && !isStart && !isEnd && (
                    <span className="absolute bottom-1 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full bg-amber-500" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-slate-200/80 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-red-600" />
              Selected Start / End
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-slate-200" />
              Weekend (excluded)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-200 border border-amber-400" />
              Public Holiday (excluded)
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

