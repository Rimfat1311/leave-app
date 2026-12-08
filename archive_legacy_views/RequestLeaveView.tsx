import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck,
  FileText,
  UploadCloud,
} from 'lucide-react';
import { leaveService } from '../services/api';
import type { LeaveBalance, LeaveType } from '../types';

interface RequestLeaveViewProps {
  onSuccess: () => void;
}

export const RequestLeaveView: React.FC<RequestLeaveViewProps> = ({ onSuccess }) => {
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [selectedTypeId, setSelectedTypeId] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [attachment, setAttachment] = useState<File | null>(null);

  const [calculatedDays, setCalculatedDays] = useState<number | null>(null);
  const [calculating, setCalculating] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const loadInitData = async () => {
      try {
        const [types, bals] = await Promise.all([
          leaveService.getLeaveTypes(),
          leaveService.getMyBalances(new Date().getFullYear()),
        ]);
        setLeaveTypes(types);
        setBalances(bals);
        if (types.length > 0) {
          setSelectedTypeId(types[0].id);
        }
      } catch (err) {
        console.error('Error fetching initial data:', err);
      }
    };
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
    let isCancelled = false;

    const calc = async () => {
      setCalculating(true);
      try {
        const days = await leaveService.calculateWorkingDays(startDate, endDate);
        if (!isCancelled) {
          setCalculatedDays(days);
        }
      } catch (err: any) {
        if (!isCancelled) {
          setCalculatedDays(null);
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

  const selectedBalance = balances.find((b) => b.leave_type_code === leaveTypes.find((lt) => lt.id === selectedTypeId)?.code);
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

    if (!selectedTypeId || !startDate || !endDate || !reason) {
      setError('Please fill in all required fields.');
      return;
    }

    if (calculatedDays === null || calculatedDays <= 0) {
      setError('The selected date range contains no working days (weekends or public holidays).');
      return;
    }

    if (selectedBalance && selectedBalance.remaining_days < calculatedDays) {
      setError(`Insufficient balance. You have ${selectedBalance.remaining_days} days available, but requested ${calculatedDays} days.`);
      return;
    }

    if (selectedType?.requires_attachment && !attachment) {
      setError(`An attachment is required for ${selectedType.name}.`);
      return;
    }

    setSubmitting(true);
    try {
      const app = await leaveService.submitApplication({
        leave_type_id: selectedTypeId,
        start_date: startDate,
        end_date: endDate,
        reason,
      });

      if (attachment) {
        await leaveService.uploadDocument(app.id, attachment);
      }

      setSuccessMsg(`Leave application ${app.application_number} submitted successfully! Your balance has been reserved pending approval.`);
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
    <div className="max-w-4xl mx-auto">
      {/* Main Form Card with Top Gradient Border matching the screenshot */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        {/* Top Decorative Gradient Line: Red to Indigo */}
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />

        <div className="p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-6 border-b border-slate-100 gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                Request Leave
              </h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Submit a new leave application with automated balance reservation and multi-tier approval workflow.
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
            {/* Leave Type Select */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-2">
                Leave Category *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
                {leaveTypes.map((lt) => {
                  const isSelected = selectedTypeId === lt.id;
                  const bal = balances.find((b) => b.leave_type_code === lt.code);
                  return (
                    <button
                      type="button"
                      key={lt.id}
                      onClick={() => setSelectedTypeId(lt.id)}
                      className={`flex flex-col text-left p-3.5 rounded-xl border transition ${
                        isSelected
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
            </div>

            {/* Date Range Selection */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  Start Date *
                </label>
                <div className="relative">
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2.5 px-3.5 text-sm text-slate-900 focus:border-red-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  End Date *
                </label>
                <div className="relative">
                  <input
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2.5 px-3.5 text-sm text-slate-900 focus:border-red-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 transition"
                  />
                </div>
              </div>
            </div>

            {/* Calculated Working Days Notification Pill */}
            {startDate && endDate && (
              <div className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs text-blue-900">
                <Calendar className="h-4 w-4 shrink-0 text-blue-600" />
                <span>
                  {calculating ? (
                    'Calculating business days (excluding weekends & public holidays)...'
                  ) : calculatedDays !== null ? (
                    <>
                      Duration:{' '}
                      <strong className="text-blue-900 font-bold text-sm">
                        {calculatedDays} working {calculatedDays === 1 ? 'day' : 'days'}
                      </strong>{' '}
                      (weekends and recorded public holidays are automatically excluded)
                    </>
                  ) : (
                    'Unable to calculate days.'
                  )}
                </span>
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
                placeholder="Please describe the purpose of your leave request..."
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
                  <p className="text-xs text-slate-600 mt-1">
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
