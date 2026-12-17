import React, { useEffect, useState } from 'react';
import { AlertCircle, CalendarCheck, CheckCircle2, Download, FileUp, ShieldAlert } from 'lucide-react';
import { extractErrorMessage, quarterlyLeaveService } from '../services/api';
import type { EmployeeQuarterlyStatusResponse, QuarterlyComplianceStatus } from '../types';

const STATUS_BADGES: Record<QuarterlyComplianceStatus, string> = {
  NOT_STARTED: 'bg-slate-100 text-slate-700',
  IN_PROGRESS: 'bg-blue-50 text-blue-700',
  COMPLETED: 'bg-emerald-50 text-emerald-700',
  EXCEPTION_REQUESTED: 'bg-amber-50 text-amber-800',
  EXCEPTION_PENDING: 'bg-amber-50 text-amber-800',
  EXCEPTION_APPROVED: 'bg-indigo-50 text-indigo-700',
  EXCEPTION_REJECTED: 'bg-red-50 text-red-700',
  NON_COMPLIANT: 'bg-red-100 text-red-800',
};

export const QuarterlyComplianceSection: React.FC = () => {
  const [data, setData] = useState<EmployeeQuarterlyStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [quarter, setQuarter] = useState<number>(1);
  const [daysRequested, setDaysRequested] = useState<number>(5);
  const [reason, setReason] = useState('');
  const [circumstances, setCircumstances] = useState('');
  const [proposedStart, setProposedStart] = useState('');
  const [proposedEnd, setProposedEnd] = useState('');
  const [declaration, setDeclaration] = useState(false);
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const loadStatus = async () => {
    setLoading(true);
    setError(null);
    try {
      const res: EmployeeQuarterlyStatusResponse = await quarterlyLeaveService.getMyStatus();
      setData(res);
      setQuarter(res.current_quarter);
    } catch (err: any) {
      setError(extractErrorMessage(err, 'Unable to load quarterly leave compliance.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleDeferralSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('year', String(data.year));
      formData.append('quarter', String(quarter));
      formData.append('days_requested', String(daysRequested));
      formData.append('reason', reason);
      formData.append('unavoidable_circumstances', circumstances);
      formData.append('proposed_start_date', proposedStart);
      formData.append('proposed_end_date', proposedEnd);
      formData.append('declaration_accepted', String(declaration));
      if (evidenceFile) {
        formData.append('evidence', evidenceFile);
      }
      await quarterlyLeaveService.submitDeferral(formData);
      setFeedback({ type: 'success', text: `Deferral request for Q${quarter} ${data.year} submitted for HR review.` });
      setShowForm(false);
      setReason('');
      setCircumstances('');
      setProposedStart('');
      setProposedEnd('');
      setDeclaration(false);
      setEvidenceFile(null);
      await loadStatus();
    } catch (err: any) {
      setFeedback({ type: 'error', text: extractErrorMessage(err, 'Failed to submit deferral request.') });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-xs text-slate-600">
        Loading Quarterly Leave Compliance...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 flex items-center justify-between">
        <span>{error || 'Quarterly compliance unavailable.'}</span>
        <button onClick={loadStatus} className="rounded-lg bg-red-600 px-3 py-1 text-white font-semibold">
          Retry
        </button>
      </div>
    );
  }

  const activeLedgers = data.deferred_ledgers.filter((l) => l.status === 'ACTIVE' && l.remaining_days > 0);
  const expiredLedgers = data.deferred_ledgers.filter((l) => l.status === 'EXPIRED');

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
      <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
      <div className="p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <CalendarCheck className="h-5 w-5 text-red-600" />
              Quarterly Leave Compliance ({data.year})
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Mandatory 5 working days per quarter (from your annual entitlement). Approved deferrals apply strictly in the immediately following quarter.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 transition self-start"
          >
            {showForm ? 'Close Deferral Form' : 'Request Quarterly Deferral'}
          </button>
        </div>

        {feedback && (
          <div
            className={`flex items-center gap-2 rounded-xl border p-3 text-xs font-medium ${
              feedback.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {feedback.type === 'error' ? <AlertCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* 4 Quarter Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {data.compliances.map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/40 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">Q{c.quarter} {c.year}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_BADGES[c.status]}`}>
                  {c.status.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 text-[11px] pt-1">
                <div>
                  <div className="text-slate-500">Required</div>
                  <div className="font-bold text-slate-900">{c.required_days}d</div>
                </div>
                <div>
                  <div className="text-slate-500">Taken</div>
                  <div className="font-bold text-emerald-700">{c.taken_days}d</div>
                </div>
                <div>
                  <div className="text-slate-500">Remaining</div>
                  <div className="font-bold text-red-600">{c.remaining_days}d</div>
                </div>
              </div>
              {c.deferred_days > 0 && (
                <div className="text-[11px] font-medium text-indigo-700">
                  Approved Deferral: {c.deferred_days}d (next quarter)
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Separate Deferred Balance Notice */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <ShieldAlert className="h-4 w-4 text-indigo-600" />
            Approved Deferred Leave Balance (Separate from Annual Leave)
          </div>
          {activeLedgers.length > 0 ? (
            <div className="space-y-1.5">
              {activeLedgers.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-indigo-100 px-3 py-2">
                  <span>
                    From <strong>Q{l.source_quarter} {l.source_year}</strong> &rarr; Valid strictly in{' '}
                    <strong>Q{l.valid_quarter} {l.valid_year}</strong> (expires {l.expires_at})
                  </span>
                  <span className="font-bold text-indigo-700">
                    {l.remaining_days} remaining ({l.used_days} used, {l.pending_days} pending)
                  </span>
                </div>
              ))}
              <p className="text-[11px] text-slate-600">
                To use approved deferred days, go to <strong>Apply for Leave</strong> and select the deferred balance option.
              </p>
            </div>
          ) : (
            <p className="text-slate-600">
              {expiredLedgers.length > 0
                ? 'You have no active deferred days available (previous deferred days have expired at the end of their permitted next quarter).'
                : 'You currently have no approved deferred leave days available.'}
            </p>
          )}
        </div>

        {/* Deferral Request Form */}
        {showForm && (
          <form onSubmit={handleDeferralSubmit} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
            <h3 className="font-bold text-slate-900">Submit Quarterly Deferral / Exception Request</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-slate-700">Quarter *</label>
                <select
                  value={quarter}
                  onChange={(e) => setQuarter(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2"
                >
                  {[1, 2, 3, 4].map((q) => (
                    <option key={q} value={q}>Q{q} {data.year}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-700">Days Requested to Defer (0.5 - 5) *</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="5"
                  required
                  value={daysRequested}
                  onChange={(e) => setDaysRequested(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2"
                />
              </div>
            </div>
            <div>
              <label className="font-semibold text-slate-700">Reason Summary *</label>
              <input
                type="text"
                required
                minLength={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Peak customer operations / critical coverage"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Explanation of Unavoidable Circumstances *</label>
              <textarea
                required
                minLength={5}
                rows={3}
                value={circumstances}
                onChange={(e) => setCircumstances(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-slate-700">Proposed Start Date (Next Quarter) *</label>
                <input
                  type="date"
                  required
                  value={proposedStart}
                  onChange={(e) => setProposedStart(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Proposed End Date (Next Quarter) *</label>
                <input
                  type="date"
                  required
                  value={proposedEnd}
                  onChange={(e) => setProposedEnd(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2"
                />
              </div>
            </div>
            <div>
              <label className="font-semibold text-slate-700 flex items-center gap-1.5">
                <FileUp className="h-3.5 w-3.5" /> Supporting Evidence (PDF, PNG, JPG, DOCX)
              </label>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.docx"
                onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-2"
              />
            </div>
            <label className="flex items-start gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={declaration}
                onChange={(e) => setDeclaration(e.target.checked)}
                required
                className="mt-0.5"
              />
              <span>
                I confirm the information above is accurate and understand approved deferred days are valid only in the immediately following quarter and expire if unused.
              </span>
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Deferral Request'}
            </button>
          </form>
        )}

        {/* Submitted Deferral Requests */}
        {data.deferral_requests.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-800">My Deferral Requests</div>
            <div className="space-y-2">
              {data.deferral_requests.map((req) => (
                <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs">
                  <div>
                    <div className="font-bold text-slate-900">
                      Q{req.quarter} {req.year} &middot; {req.days_requested}d &middot; {req.reason}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Proposed: {req.proposed_start_date} to {req.proposed_end_date}
                      {req.review_comments ? ` · Review: ${req.review_comments}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {req.has_evidence && (
                      <button
                        type="button"
                        onClick={() => quarterlyLeaveService.downloadEvidence(req.id, req.evidence_original_name || 'evidence')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3 w-3" /> Evidence
                      </button>
                    )}
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-800">
                      {req.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
