import React, { useEffect, useState } from 'react';
import { CheckCircle, RefreshCw, Settings, ShieldAlert, X } from 'lucide-react';
import { extractErrorMessage, leaveService } from '../../services/api';
import type { CapacityForecastReport, Team, TeamCoverageSummary } from '../../types';

interface AdminTeamCapacityTabProps {
  isAdmin: boolean;
  refreshTrigger: number;
  onStatusMsg: (msg: { type: 'error' | 'success'; text: string } | null) => void;
}

export const AdminTeamCapacityTab: React.FC<AdminTeamCapacityTabProps> = ({
  isAdmin,
  refreshTrigger,
  onStatusMsg,
}) => {
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamCoverages, setTeamCoverages] = useState<TeamCoverageSummary[]>([]);
  const [editingTeam, setEditingTeam] = useState<Team | null>(null);
  const [editMaxLeave, setEditMaxLeave] = useState(1);
  const [editMinStaff, setEditMinStaff] = useState(1);
  const [editIsActive, setEditIsActive] = useState(true);
  const [savingCapacity, setSavingCapacity] = useState(false);

  const [forecastHorizon, setForecastHorizon] = useState<30 | 60 | 90>(30);
  const [forecastData, setForecastData] = useState<CapacityForecastReport | null>(null);
  const [loadingForecast, setLoadingForecast] = useState(false);

  const loadForecast = async (horizon: 30 | 60 | 90) => {
    setLoadingForecast(true);
    try {
      const data = await leaveService.getCapacityForecast(horizon);
      setForecastData(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingForecast(false);
    }
  };

  const loadTeamCapacity = async () => {
    try {
      const [tList, covList] = await Promise.all([
        leaveService.getTeams(),
        leaveService.getTeamOperationalCoverage().catch(() => []),
      ]);
      setTeams(tList);
      setTeamCoverages(covList);
      await loadForecast(forecastHorizon);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    loadTeamCapacity();
  }, [refreshTrigger]);

  const handleSaveCapacity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTeam) return;

    setSavingCapacity(true);
    onStatusMsg(null);
    try {
      const updated = await leaveService.updateTeamCapacity(editingTeam.id, {
        max_concurrent_leave: editMaxLeave,
        min_active_staff: editMinStaff,
        is_capacity_active: editIsActive,
      });
      onStatusMsg({
        type: 'success',
        text: `Capacity configuration updated for ${updated.name}: Max Leave = ${updated.max_concurrent_leave}, Min Staff = ${updated.min_active_staff}`,
      });
      setEditingTeam(null);
      loadTeamCapacity();
    } catch (err: any) {
      onStatusMsg({
        type: 'error',
        text: extractErrorMessage(err, 'Failed to update team capacity configuration.'),
      });
    } finally {
      setSavingCapacity(false);
    }
  };

  return (
    <>
      <div className="space-y-6">
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-amber-500 to-indigo-600" />
          <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900">CX Team Capacity & Continuity Control</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Live operational staffing limits, concurrent leave thresholds, and business continuity thresholds for HBM Customer Experience teams.
              </p>
            </div>
          </div>

          <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6">
            {teams.map((t) => {
              const cov = teamCoverages.find((c) => c.team_id === t.id);
              return (
                <div
                  key={t.id}
                  className={`rounded-2xl border p-4 sm:p-5 space-y-4 transition-all min-w-0 ${
                    cov?.has_shortage_today
                      ? 'border-amber-300 bg-amber-50/40 shadow-sm'
                      : 'border-slate-200 bg-slate-50/50 hover:shadow-md'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-base font-black text-slate-900 tracking-tight break-words">{t.name}</h4>
                        <span className="rounded-md bg-slate-200 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700 shrink-0">
                          {t.code}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {t.members?.length || 0} departmental member{t.members?.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                        t.is_capacity_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {t.is_capacity_active ? 'Active Rules' : 'Inactive'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Max Leave</span>
                      <div className="text-xl font-black text-slate-900 mt-0.5">{t.max_concurrent_leave}</div>
                      <span className="text-[10px] text-slate-500">simultaneous</span>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Min Duty</span>
                      <div className="text-xl font-black text-slate-900 mt-0.5">{t.min_active_staff}</div>
                      <span className="text-[10px] text-slate-500">active staff</span>
                    </div>
                  </div>

                  {cov && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Staff Available Today:</span>
                        <strong className="text-slate-900">
                          {cov.available_today} / {cov.total_members}
                        </strong>
                      </div>
                      <div className="flex items-center justify-between text-slate-600">
                        <span>On Approved Leave Today:</span>
                        <strong className={cov.on_leave_today > 0 ? 'text-amber-600' : 'text-slate-900'}>
                          {cov.on_leave_today}
                        </strong>
                      </div>
                      {cov.has_shortage_today && (
                        <div className="flex items-center gap-1.5 text-amber-700 bg-amber-100/80 rounded-lg p-2 font-bold text-[11px]">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          <span>Staffing Shortage Alert Today!</span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5 pt-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Team Roster</span>
                    <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                      {t.members && t.members.length > 0 ? (
                        t.members.map((m) => (
                          <div
                            key={m.id}
                            className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-[11px] border border-slate-100"
                          >
                            <span className="font-semibold text-slate-800 truncate min-w-0">
                              {m.first_name} {m.last_name}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400 shrink-0">{m.employee_code}</span>
                          </div>
                        ))
                      ) : (
                        <p className="text-[11px] italic text-slate-400">No members assigned.</p>
                      )}
                    </div>
                  </div>

                  {isAdmin && (
                    <button
                      onClick={() => {
                        setEditingTeam(t);
                        setEditMaxLeave(t.max_concurrent_leave);
                        setEditMinStaff(t.min_active_staff);
                        setEditIsActive(t.is_capacity_active);
                      }}
                      className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition shadow-sm"
                    >
                      <Settings className="h-3.5 w-3.5 text-slate-500" />
                      <span>Configure Rules</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-indigo-600 to-purple-600" />
          <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">Prospective Staffing Shortage Forecast</h3>
                <span className="rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold px-2 py-0.5 uppercase tracking-wide shrink-0">
                  Live Predictive Engine
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Identifies projected capacity breaches across working days for 30, 60, or 90 day planning horizons.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200 self-start sm:self-auto shrink-0">
              {([30, 60, 90] as const).map((h) => (
                <button
                  key={h}
                  onClick={() => {
                    setForecastHorizon(h);
                    loadForecast(h);
                  }}
                  className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-bold transition whitespace-nowrap ${
                    forecastHorizon === h ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Next {h} Days
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 sm:p-6">
            {loadingForecast ? (
              <div className="py-12 text-center text-xs text-slate-400">
                <RefreshCw className="h-5 w-5 animate-spin mx-auto text-red-600 mb-2" />
                <span>Computing prospective staffing availability across calendar working dates...</span>
              </div>
            ) : forecastData ? (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 min-w-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Forecast Horizon</span>
                    <div className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5 break-words">
                      {forecastData.start_date} → {forecastData.end_date}
                    </div>
                    <span className="text-[11px] text-slate-500">{forecastData.total_working_days} working days evaluated</span>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 min-w-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Teams Monitored</span>
                    <div className="text-sm sm:text-base font-extrabold text-slate-900 mt-0.5">
                      {forecastData.teams.length} HBM CX Teams
                    </div>
                    <span className="text-[11px] text-slate-500">OUTBOUND, INFOBIP, EMAIL</span>
                  </div>

                  <div
                    className={`rounded-xl border p-4 min-w-0 ${
                      forecastData.has_shortages
                        ? 'border-amber-300 bg-amber-50 text-amber-950'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    }`}
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-60">
                      Prospective Shortages
                    </span>
                    <div className="text-sm sm:text-base font-extrabold mt-0.5">
                      {forecastData.total_shortages_count} breach date
                      {forecastData.total_shortages_count === 1 ? '' : 's'}
                    </div>
                    <span className="text-[11px] opacity-80">
                      {forecastData.has_shortages ? 'Action required by supervisors' : 'All teams well-staffed'}
                    </span>
                  </div>
                </div>

                {forecastData.has_shortages ? (
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Projected Staffing Shortage Incidents
                    </h4>
                    {forecastData.teams
                      .filter((t) => t.daily_breaches.length > 0)
                      .map((t) => (
                        <div key={t.team_id} className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 sm:p-5 space-y-3">
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <h5 className="font-extrabold text-slate-900">{t.team_name}</h5>
                              <span className="rounded bg-amber-200 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                                {t.daily_breaches.length} shortage day{t.daily_breaches.length === 1 ? '' : 's'}
                              </span>
                            </div>
                            <span className="text-xs text-slate-600">
                              Max allowed leave: <strong>{t.max_concurrent_leave}</strong> | Min duty:{' '}
                              <strong>{t.min_active_staff}</strong>
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                            {t.daily_breaches.map((b) => (
                              <div
                                key={b.date}
                                className="rounded-xl border border-amber-300 bg-white p-3.5 space-y-2 text-xs shadow-sm min-w-0"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <strong className="text-slate-900">
                                    {b.date} ({b.day_name.slice(0, 3)})
                                  </strong>
                                  <span className="rounded px-2 py-0.5 text-[10px] font-bold bg-red-100 text-red-800 shrink-0">
                                    {b.concurrent_breach ? 'Over Limit' : 'Low Duty'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-slate-600 text-[11px]">
                                  <span>Simultaneous Absent:</span>
                                  <strong className="text-red-600">
                                    {b.absent_count} / {b.total_members}
                                  </strong>
                                </div>
                                <div className="flex items-center justify-between text-slate-600 text-[11px]">
                                  <span>Projected Active Staff:</span>
                                  <strong
                                    className={
                                      b.projected_active_staff < b.min_active_staff ? 'text-amber-700' : 'text-slate-800'
                                    }
                                  >
                                    {b.projected_active_staff} (req {b.min_active_staff})
                                  </strong>
                                </div>
                                <div className="pt-1 border-t border-slate-100 text-[10px] text-slate-500">
                                  <span className="font-semibold text-slate-700">Scheduled: </span>
                                  {b.absent_employees.map((e) => e.employee_name).join(', ')}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center text-xs text-emerald-900">
                    <CheckCircle className="h-8 w-8 text-emerald-600 mx-auto mb-2" />
                    <p className="font-bold text-emerald-950 text-sm">Optimal Operational Coverage</p>
                    <p className="text-emerald-800 mt-1">
                      No team staffing shortages or concurrent leave threshold breaches are projected for the next{' '}
                      {forecastHorizon} days based on approved and pending leave records.
                    </p>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {editingTeam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-amber-500 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Configure Capacity Rules</h3>
                  <p className="text-xs text-slate-500">
                    {editingTeam.name} ({editingTeam.code})
                  </p>
                </div>
                <button
                  onClick={() => setEditingTeam(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSaveCapacity} className="mt-4 space-y-4 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Max Concurrent Employees on Leave</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    required
                    value={editMaxLeave}
                    onChange={(e) => setEditMaxLeave(parseInt(e.target.value, 10) || 1)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-sm font-bold text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Min Active Staff Required on Duty</label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    required
                    value={editMinStaff}
                    onChange={(e) => setEditMinStaff(parseInt(e.target.value, 10) || 0)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-sm font-bold text-slate-900"
                  />
                </div>
                <div className="flex items-center gap-2 pt-2">
                  <input
                    type="checkbox"
                    id="edit-is-active"
                    checked={editIsActive}
                    onChange={(e) => setEditIsActive(e.target.checked)}
                    className="rounded text-red-600 h-4 w-4"
                  />
                  <label htmlFor="edit-is-active" className="text-xs text-slate-800 font-bold">
                    Enforce Capacity Rules for this Team
                  </label>
                </div>
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditingTeam(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingCapacity}
                    className="rounded-xl bg-red-600 px-4 py-2 font-bold text-white hover:bg-red-700 shadow-sm disabled:opacity-50"
                  >
                    {savingCapacity ? 'Saving...' : 'Save Configuration'}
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
