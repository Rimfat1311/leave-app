import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck,
  FileText,
  ShieldAlert,
  UploadCloud,
} from 'lucide-react';
import { LeaveDateRangePicker, getNextWorkingDay } from '../components/LeaveDateRangePicker';
import { leaveService, quarterlyLeaveService } from '../services/api';
import type { CapacityCheckResult, DeferredLedgerResponse, LeaveBalance, LeaveType, PublicHoliday } from '../types';

interface ApplyLeaveViewProps {
  onSuccess: () => void;
}

export const ApplyLeaveView: React.FC<ApplyLeaveViewProps> = ({ onSuccess }) => {
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [publicHolidays, setPublicHolidays] = useState<PublicHoliday[]>([]);
  const [deferredLedgers, setDeferredLedgers] = useState<DeferredLedgerResponse[]>([]);
  const [selectedLedgerId, setSelectedLedgerId] = useState<string>('');
  const [selectedTypeId, setSelectedTypeId] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [attachment, setAttachment] = useState<File | null>(null);

  const [calculatedDays, setCalculatedDays] = useState<number | null>(null);
  const [capacityCheck, setCapacityCheck] = useState<CapacityCheckResult | null>(null);
  const [calculating, setCalculating] = useState<boolean>(false);
  const [capacityNotice, setCapacityNotice] = useState<CapacityCheckResult | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [acknowledgedCapacity, setAcknowledgedCapacity] = useState<boolean>(false);
  const [loadingCategories, setLoadingCategories] = useState<boolean>(true);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadInitData = async () => {
    setLoadingCategories(true);
    setCategoriesError(null);
    try {
      const [typesResult, balsResult, qtrResult, holidayResult] = await Promise.allSettled([
        leaveService.getLeaveTypes(),
        leaveService.getMyBalances(new Date().getFullYear()),
        quarterlyLeaveService.getMyStatus(),
        leaveService.getPublicHolidays(new Date().getFullYear()),
      ]);

      if (typesResult.status === 'fulfilled') {
        setLeaveTypes(typesResult.value);
        if (typesResult.value.length > 0) {
          setSelectedTypeId((prev) => prev || typesResult.value[0].id);
        }
      } else {
        console.error('Error fetching leave categories:', typesResult.reason);
        setCategoriesError('Unable to load leave categories. Please try again.');
      }

      if (balsResult.status === 'fulfilled') {
        setBalances(balsResult.value);
      } else {
        console.error('Error fetching leave balances:', balsResult.reason);
      }

      if (qtrResult.status === 'fulfilled') {
        const activeLedgers = (qtrResult.value.deferred_ledgers || []).filter(
          (l: DeferredLedgerResponse) => l.status === 'ACTIVE' && l.remaining_days > 0
        );
        setDeferredLedgers(activeLedgers);
      }

      if (holidayResult.status === 'fulfilled') {
        setPublicHolidays(holidayResult.value);
      }
    } finally {
      setLoadingCategories(false);
    }
  };

  useEffect(() => {
    loadInitData();
  }, []);

  // Calculate working days whenever dates change
  useEffect(() => {
    if (!startDate || !endDate) {
      setCalculatedDays(null);
      return;
    }
    if (startDate > endDate) {
      setError('Start date cannot be after end date.');
      setCalculatedDays(null);
      return;
    }

    setError(null);
    setAcknowledgedCapacity(false);
    let isCancelled = false;

    const calc = async () => {
      setCalculating(true);
      try {
        const [days, cap] = await Promise.all([
          leaveService.calculateWorkingDays(startDate, endDate),
          leaveService.checkLeaveCapacity(startDate, endDate).catch(() => null),
        ]);
        if (!isCancelled) {
          setCalculatedDays(days);
          setCapacityNotice(cap);
          setCapacityCheck(cap);
        }
      } catch (err: any) {
        if (!isCancelled) {
          setCalculatedDays(null);
          setCapacityNotice(null);
          setCapacityCheck(null);
          setError(err.response?.data?.detail || 'Failed to calculate business days.');
        }
      } finally {
        if (!isCancelled) setCalculating(false);
      }
    };

    calc();
    return () => {
      isCancelled = true;
    };
  }, [startDate, endDate]);

  const selectedBalance = balances.find(
    (b) => b.leave_type_code === leaveTypes.find((lt) => lt.id === selectedTypeId)?.code
  );
  const selectedType = leaveTypes.find((lt) => lt.id === selectedTypeId);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setAttachment(e.target.files[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!selectedTypeId || !startDate || !endDate || !reason.trim()) {
      setError('Please fill in all required fields.');
      return;
    }

    if (calculatedDays === null || calculatedDays <= 0) {
      setError('The selected date range contains no working days (weekends or public holidays).');
      return;
    }

    if (!selectedLedgerId && selectedBalance && selectedBalance.remaining_days < calculatedDays) {
      setError(
        `Insufficient balance. You have ${selectedBalance.remaining_days} days available, but requested ${calculatedDays} days.`
      );
      return;
    }

    if (selectedType?.requires_attachment && !attachment) {
      setError(`Supporting documentation is required for ${selectedType.name}.`);
      return;
    }

    if (capacityCheck?.has_conflict && !acknowledgedCapacity) {
      setError(
        'Please acknowledge the Team Capacity Notice before submitting this application for special supervisor review.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const app = await leaveService.submitApplication({
        leave_type_id: selectedTypeId,
        start_date: startDate,
        end_date: endDate,
        reason: reason.trim(),
        is_deferred_leave: Boolean(selectedLedgerId),
        deferred_ledger_id: selectedLedgerId || null,
      });

      if (attachment) {
        await leaveService.uploadDocument(app.id, attachment);
      }

      setSuccessMsg(
        `Leave application ${app.application_number} submitted successfully! Your balance has been reserved pending approval.`
      );
      setReason('');
      setAttachment(null);
      setTimeout(() => {
        onSuccess();
      }, 1500);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || 'Failed to submit leave application.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header Info */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Apply for Leave</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Submit a formal leave request with automated business day calculations and entitlement verification.
          </p>
        </div>
      </div>

      {/* Main Form Card with Top Gradient Border matching the screenshot */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        {/* Top Decorative Gradient Line: Red to Indigo */}
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

        <div className="p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-6 border-b border-slate-100 gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                Leave Application Form
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Ensure all required dates and details are completed accurately before submitting.
              </p>
            </div>

            {selectedBalance && (
              <div className="flex items-center gap-3 bg-red-50/70 border border-red-200/60 rounded-xl px-4 py-2.5">
                <Clock className="h-5 w-5 text-red-600" />
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-red-700">
                    Remaining {selectedBalance.leave_type_code}
                  </div>
                  <div className="text-lg font-bold text-red-700 leading-none mt-0.5">
                    {selectedBalance.remaining_days}{' '}
                    <span className="text-xs font-medium">days</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div className="mt-6 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-800">
              <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="mt-6 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-6">
            {/* Optional Approved Deferred Leave Source */}
            {deferredLedgers.length > 0 && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-2">
                <label className="block text-xs font-bold text-indigo-900 uppercase tracking-wider">
                  Balance Source (Ordinary Annual Leave vs. Approved Deferred Leave)
                </label>
                <select
                  value={selectedLedgerId}
                  onChange={(e) => setSelectedLedgerId(e.target.value)}
                  className="w-full rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
                >
                  <option value="">Use Ordinary Leave Balance</option>
                  {deferredLedgers.map((l) => (
                    <option key={l.id} value={l.id}>
                      Approved Deferred Days from Q{l.source_quarter} {l.source_year} ({l.remaining_days}d remaining · Valid only in Q{l.valid_quarter} {l.valid_year})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Leave Type Select */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-2">
                Leave Category *
              </label>
              {loadingCategories ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs font-medium text-slate-600">
                  Loading leave categories...
                </div>
              ) : categoriesError ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-700">
                  <span>{categoriesError}</span>
                  <button
                    type="button"
                    onClick={loadInitData}
                    className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    Retry
                  </button>
                </div>
              ) : leaveTypes.length === 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-800">
                  No active leave categories are configured yet. Please contact HR/Admin to initialize leave policies.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                  {leaveTypes.map((lt) => {
                    const isSelected = selectedTypeId === lt.id;
                    const bal = balances.find((b) => b.leave_type_code === lt.code);
                    return (
                      <button
                        type="button"
                        key={lt.id}
                        onClick={() => setSelectedTypeId(lt.id)}
                        className={`flex flex-col text-left p-3.5 rounded-xl border transition ${isSelected
                          ? 'border-red-600 bg-red-50/60 ring-2 ring-red-600/20'
                          : 'border-slate-200 bg-slate-50/30 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                      >
                        <span className={`text-sm font-bold ${isSelected ? 'text-red-700' : 'text-slate-800'}`}>
                          {lt.name}
                        </span>
                        <span className="text-xs text-slate-500 mt-0.5">
                          {bal ? `${bal.remaining_days} days available` : `${lt.annual_days} days/yr`}
                        </span>
                        {lt.requires_attachment && (
                          <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 w-fit">
                            Doc Required
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Interactive Date Range Selection */}
            <LeaveDateRangePicker
              startDate={startDate}
              endDate={endDate}
              holidays={publicHolidays}
              onChangeRange={(s, e) => {
                setStartDate(s);
                setEndDate(e);
              }}
            />

            {/* Calculated Working Days, Return-to-Work & Balance Impact */}
            {startDate && endDate && (() => {
              const holidaySet = new Set(publicHolidays.map((h) => h.holiday_date));
              const [ey, em, ed] = endDate.split('-').map(Number);
              const returnDate = ey && em && ed ? getNextWorkingDay(new Date(ey, em - 1, ed), holidaySet) : null;
              const returnLabel = returnDate
                ? returnDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
                : null;
              const activeLedger = deferredLedgers.find((l) => l.id === selectedLedgerId);
              const availableDays = activeLedger ? activeLedger.remaining_days : selectedBalance?.remaining_days;
              const projectedRemaining =
                availableDays !== undefined && calculatedDays !== null ? availableDays - calculatedDays : null;
              const isInsufficient = projectedRemaining !== null && projectedRemaining < 0;

              return (
                <div className={`rounded-2xl border p-4 text-xs space-y-2 ${
                  isInsufficient
                    ? 'border-red-200 bg-red-50/70 text-red-900'
                    : 'border-blue-200 bg-blue-50/70 text-blue-900'
                }`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Calendar className={`h-4 w-4 shrink-0 ${isInsufficient ? 'text-red-600' : 'text-blue-600'}`} />
                      <span>
                        {calculating ? (
                          'Calculating business days (excluding weekends & public holidays)...'
                        ) : calculatedDays !== null ? (
                          <>
                            Duration:{' '}
                            <strong className="font-bold text-sm">
                              {calculatedDays} working {calculatedDays === 1 ? 'day' : 'days'}
                            </strong>{' '}
                            (weekends &amp; holidays excluded)
                          </>
                        ) : (
                          'Unable to calculate days.'
                        )}
                      </span>
                    </div>

                    {!calculating && returnLabel && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-slate-700 border border-slate-200/80">
                        Return to work: {returnLabel}
                      </span>
                    )}
                  </div>

                  {!calculating && projectedRemaining !== null && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-blue-200/50 text-[11px]">
                      <span className="font-semibold">
                        {activeLedger ? 'Deferred Balance' : `${selectedType?.name || 'Leave'} Balance`}:
                      </span>
                      <span>
                        {availableDays} days →{' '}
                        <strong className={isInsufficient ? 'text-red-700' : 'text-emerald-700'}>
                          {projectedRemaining} days remaining
                        </strong>
                      </span>
                      {isInsufficient && (
                        <span className="font-semibold text-red-700">
                          (Insufficient balance for this request)
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Team Capacity Notice Banner */}
            {capacityNotice && capacityNotice.has_conflict && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 space-y-2 text-xs shadow-sm">
                <div className="flex items-center gap-2 text-amber-900 font-bold text-sm">
                  <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0" />
                  <h4>TEAM CAPACITY NOTICE</h4>
                </div>
                <div className="text-amber-800 space-y-1 pl-7">
                  <p>
                    <span className="font-semibold">Team:</span> {capacityNotice.team_name} ({capacityNotice.team_code})
                  </p>
                  <p>
                    <span className="font-semibold">Maximum simultaneous leave:</span> {capacityNotice.max_concurrent_leave} employee(s)
                  </p>
                  <p>
                    <span className="font-semibold">Minimum active staff required:</span> {capacityNotice.min_active_staff}
                  </p>
                  <p className="text-amber-900 font-medium">
                    Requested period overlaps with existing approved/pending leave on {capacityNotice.exceeded_dates.length} date(s):{' '}
                    <span className="font-mono font-semibold bg-amber-100 px-1 py-0.5 rounded">
                      {capacityNotice.exceeded_dates.slice(0, 5).join(', ')}
                      {capacityNotice.exceeded_dates.length > 5 ? '...' : ''}
                    </span>
                  </p>
                  <p className="italic text-amber-700 pt-1">
                    Your request may affect team operational coverage and requires supervisor review.
                  </p>
                </div>
              </div>
            )}

            {/* Reason Text Area */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Reason for Leave *
              </label>
              <textarea
                required
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Please describe the purpose of your leave request and handover plans..."
                className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 transition"
              />
            </div>

            {/* Drag & Drop File Upload Zone matching the user's screenshot */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Supporting Documentation {selectedType?.requires_attachment ? '(Required)' : '(Optional)'}
              </label>
              <div className="relative rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50 p-6 sm:p-8 text-center hover:bg-slate-50/80 transition">
                <input
                  type="file"
                  id="leave-file-input"
                  onChange={handleFileChange}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
                <div className="flex flex-col items-center">
                  {/* Red Upload Icon in soft red badge matching screenshot */}
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600 mb-3 shadow-sm">
                    <UploadCloud className="h-7 w-7" />
                  </div>
                  <div className="text-sm font-semibold text-slate-800">
                    {attachment ? attachment.name : 'Click to choose file or drag & drop here'}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Accepts PDF, PNG, JPG, or DOC (Max 10MB)
                  </p>
                  {attachment && (
                    <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
                      <FileCheck className="h-3.5 w-3.5 text-emerald-600" />
                      {(attachment.size / 1024 / 1024).toFixed(2)} MB attached
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Team Capacity Notice Banner */}
            {capacityCheck?.has_conflict && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-5 text-amber-900 shadow-sm space-y-2.5">
                <div className="flex items-center gap-2 font-bold text-amber-950 text-sm tracking-wide">
                  <AlertTriangle className="h-5 w-5 text-amber-600 flex-shrink-0" />
                  <span>TEAM CAPACITY NOTICE</span>
                </div>
                <div className="text-xs space-y-1 text-amber-900/90">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-700">Team:</span>
                    <span className="font-bold text-amber-950">{capacityCheck.team_name}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                      Max simultaneous leave: {capacityCheck.max_concurrent_leave} employee(s)
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700">Operational Rule:</span> Minimum{' '}
                    <strong>{capacityCheck.min_active_staff}</strong> employee(s) required on duty.
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700">Affected Dates Exceeding Limit:</span>{' '}
                    <span className="font-bold text-red-700 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                      {capacityCheck.exceeded_dates.join(', ')}
                    </span>
                  </div>
                  <p className="pt-2 text-xs text-amber-900 border-t border-amber-200/60 leading-relaxed font-medium">
                    Requested period overlaps with existing approved or reserved team leave application(s). Your request may affect team operational coverage and requires supervisor review.
                  </p>

                  <div className="pt-2.5 flex items-start gap-2.5 border-t border-amber-200/80">
                    <input
                      type="checkbox"
                      id="ack-capacity"
                      checked={acknowledgedCapacity}
                      onChange={(e) => setAcknowledgedCapacity(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-amber-400 text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                    <label htmlFor="ack-capacity" className="text-xs font-bold text-amber-950 cursor-pointer select-none">
                      I acknowledge that my team has reached capacity on these dates, and I am requesting an exception subject to supervisor operational review.
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* Bottom Actions */}
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                  setReason('');
                  setAttachment(null);
                  setError(null);
                  setAcknowledgedCapacity(false);
                }}
                className="rounded-xl border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
              >
                Clear Form
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex items-center gap-2 rounded-xl bg-red-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-red-700 active:scale-95 disabled:opacity-50 transition"
              >
                <FileText className="h-4 w-4" />
                <span>{submitting ? 'Submitting Application...' : 'Submit Application'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

