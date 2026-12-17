import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, Send, XCircle } from 'lucide-react';
import { extractErrorMessage, leaveService, quarterlyLeaveService } from '../services/api';
import type {
  DeferralRequestResponse,
  QuarterlyComplianceItem,
  QuarterlyNotificationLogItem,
  Team,
} from '../types';

export const AdminQuarterlyComplianceTab: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const currentYear = new Date().getFullYear();
  const currentQuarter = Math.floor(new Date().getMonth() / 3) + 1;

  const [year, setYear] = useState<number>(currentYear);
  const [quarter, setQuarter] = useState<number>(currentQuarter);
  const [teamId, setTeamId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [items, setItems] = useState<QuarterlyComplianceItem[]>([]);
  const [deferrals, setDeferrals] = useState<DeferralRequestResponse[]>([]);
  const [logs, setLogs] = useState<QuarterlyNotificationLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [reviewComments, setReviewComments] = useState<Record<string, string>>({});

  const loadAll = async () => {
    setLoading(true);
    try {
      const [teamList, overview, defList, notifLogs] = await Promise.all([
        leaveService.getTeams().catch(() => []),
        quarterlyLeaveService.getAdminOverview({
          year,
          quarter,
          team_id: teamId || undefined,
          status: statusFilter || undefined,
        }),
        quarterlyLeaveService.getAdminDeferrals({ year, quarter }),
        isAdmin ? quarterlyLeaveService.getNotificationLogs({ year, quarter }).catch(() => []) : Promise.resolve([]),
      ]);
      setTeams(teamList);
      setItems(overview);
      setDeferrals(defList);
      setLogs(notifLogs);
    } catch (err: any) {
      setMsg({ type: 'error', text: extractErrorMessage(err, 'Failed to load quarterly compliance data.') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [year, quarter, teamId, statusFilter]);

  const handleReview = async (id: string, action: 'APPROVE' | 'REJECT') => {
    setMsg(null);
    try {
      await quarterlyLeaveService.reviewDeferral(id, action, reviewComments[id]);
      setMsg({ type: 'success', text: `Deferral request ${action === 'APPROVE' ? 'approved' : 'rejected'}.` });
      await loadAll();
    } catch (err: any) {
      setMsg({ type: 'error', text: extractErrorMessage(err, 'Failed to review deferral request.') });
    }
  };

  const handleSendReminders = async () => {
    setMsg(null);
    try {
      const res = await quarterlyLeaveService.runReminders(7);
      setMsg({
        type: 'success',
        text: `Quarterly reminders processed: ${res.sent} sent, ${res.skipped} skipped, ${res.failed} failed.`,
      });
      await loadAll();
    } catch (err: any) {
      setMsg({ type: 'error', text: extractErrorMessage(err, 'Failed to trigger reminders.') });
    }
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div
          className={`rounded-xl border p-3.5 text-xs font-medium ${
            msg.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Compliance Overview Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
        <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Quarterly Leave Compliance (5 Days / Quarter)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Monitor compliance across all employees, review deferral requests, and export reports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold"
            >
              {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <select
              value={quarter}
              onChange={(e) => setQuarter(Number(e.target.value))}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold"
            >
              {[1, 2, 3, 4].map((q) => (
                <option key={q} value={q}>Q{q}</option>
              ))}
            </select>
            <select
              value={teamId}
              onChange={(e) => setTeamId(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold"
            >
              <option value="">All Teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold"
            >
              <option value="">All Statuses</option>
              <option value="NOT_STARTED">Not Started</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="COMPLETED">Completed</option>
              <option value="EXCEPTION_REQUESTED">Exception Requested</option>
              <option value="EXCEPTION_APPROVED">Exception Approved</option>
              <option value="NON_COMPLIANT">Non-Compliant</option>
            </select>
            <button
              type="button"
              onClick={() => quarterlyLeaveService.exportComplianceCsv(year, quarter)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={handleSendReminders}
                className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700"
              >
                <Send className="h-3.5 w-3.5" /> Run Reminders
              </button>
            )}
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-100">
              <tr>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Team</th>
                <th className="px-4 py-3">Required</th>
                <th className="px-4 py-3">Taken</th>
                <th className="px-4 py-3">Remaining</th>
                <th className="px-4 py-3">Deferred</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-bold text-slate-900">
                    {item.employee_name} <span className="font-mono text-[11px] text-slate-500">({item.employee_code})</span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{item.team_name || 'Unassigned'}</td>
                  <td className="px-4 py-3 font-semibold">{item.required_days}d</td>
                  <td className="px-4 py-3 font-semibold text-emerald-700">{item.taken_days}d</td>
                  <td className="px-4 py-3 font-semibold text-red-600">{item.remaining_days}d</td>
                  <td className="px-4 py-3 font-semibold text-indigo-700">{item.deferred_days}d</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-800">
                      {item.status.replace(/_/g, ' ')}
                    </span>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    No compliance records match the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Deferral Requests Queue */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-6 space-y-4">
        <h3 className="text-sm font-bold text-slate-900">Quarterly Deferral / Exception Requests</h3>
        {deferrals.length === 0 ? (
          <p className="text-xs text-slate-500">No deferral requests for Q{quarter} {year}.</p>
        ) : (
          <div className="space-y-3">
            {deferrals.map((req) => (
              <div key={req.id} className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900">
                    {req.employee_name} ({req.employee_code}) &middot; Q{req.quarter} {req.year} &middot; {req.days_requested}d
                  </div>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-800">
                    {req.status}
                  </span>
                </div>
                <div className="text-slate-700"><strong>Reason:</strong> {req.reason}</div>
                <div className="text-slate-600">{req.unavoidable_circumstances}</div>
                <div className="text-slate-500">
                  Proposed Next-Quarter Dates: {req.proposed_start_date} to {req.proposed_end_date}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {req.has_evidence && (
                    <button
                      type="button"
                      onClick={() => quarterlyLeaveService.downloadEvidence(req.id, req.evidence_original_name || 'evidence')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" /> Supporting Evidence
                    </button>
                  )}
                  {isAdmin && req.status === 'PENDING' && (
                    <>
                      <input
                        type="text"
                        placeholder="Review comment (optional)"
                        value={reviewComments[req.id] || ''}
                        onChange={(e) => setReviewComments((prev) => ({ ...prev, [req.id]: e.target.value }))}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs flex-1 min-w-[180px]"
                      />
                      <button
                        type="button"
                        onClick={() => handleReview(req.id, 'APPROVE')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReview(req.id, 'REJECT')}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1 font-semibold text-white hover:bg-red-700"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Notification History */}
      {isAdmin && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-6 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Quarterly Reminder Notification History</h3>
          {logs.length === 0 ? (
            <p className="text-xs text-slate-500">No reminders logged for Q{quarter} {year} yet.</p>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-100">
                  <tr>
                    <th className="px-3 py-2">Employee</th>
                    <th className="px-3 py-2">Recipient</th>
                    <th className="px-3 py-2">Trigger</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Attempts</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-3 py-2 font-semibold">{l.employee_name}</td>
                      <td className="px-3 py-2 text-slate-600">{l.recipient_email}</td>
                      <td className="px-3 py-2">{l.days_before_end}d before Q{l.quarter} end</td>
                      <td className="px-3 py-2">{l.email_sent ? 'Delivered' : `Failed (${l.error_summary || 'error'})`}</td>
                      <td className="px-3 py-2">{l.attempts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
