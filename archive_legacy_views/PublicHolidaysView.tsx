import React, { useState, useEffect } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { leaveService } from '../services/api';
import type { HolidaySyncStatus, PublicHoliday } from '../types';

export const PublicHolidaysView: React.FC = () => {
  const { role } = useAuth();
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const [syncStatus, setSyncStatus] = useState<HolidaySyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isGovtModalOpen, setIsGovtModalOpen] = useState(false);

  // Filter state
  const [searchTerm, setSearchTerm] = useState('');
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number | 'ALL'>(currentYear);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'CONFIRMED' | 'PREDICTED'>('ALL');

  // Manual Add state
  const [newName, setNewName] = useState('');
  const [newDate, setNewDate] = useState('');
  const [isRecurring, setIsRecurring] = useState(false);

  // Government announcement simulation state
  const [govtName, setGovtName] = useState('');
  const [govtDate, setGovtDate] = useState('');
  const [govtUrl, setGovtUrl] = useState('');
  const [govtAuthority, setGovtAuthority] = useState('Federal Ministry of Interior');
  const [govtAutoPublish, setGovtAutoPublish] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [hols, status] = await Promise.all([
        leaveService.getPublicHolidays(selectedYear === 'ALL' ? undefined : selectedYear),
        leaveService.getHolidaySyncStatus().catch(() => null),
      ]);
      setHolidays(hols);
      if (status) setSyncStatus(status);
    } catch (err) {
      console.error(err);
      setError('Failed to fetch holidays data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [selectedYear]);

  const handleSyncAll = async () => {
    setSyncing(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await leaveService.triggerHolidaySync('NG');
      setSuccess(`Sync complete! Added ${res.statutory_added} statutory holidays, synced ${res.external_api_synced} from API.`);
      await loadData();
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to trigger holiday synchronization.');
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await leaveService.createPublicHoliday({
        name: newName,
        holiday_date: newDate,
        is_recurring: isRecurring,
      });
      setSuccess('Holiday added successfully.');
      setIsModalOpen(false);
      setNewName('');
      setNewDate('');
      setIsRecurring(false);
      await loadData();
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to add public holiday.');
    }
  };

  const handleGovtAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      const res = await leaveService.announceGovernmentHoliday({
        name: govtName,
        holiday_date: govtDate,
        announcement_url: govtUrl,
        source_details: govtAuthority,
        jurisdiction: 'NATIONAL',
        is_verified: true,
        auto_publish: govtAutoPublish,
      });

      const affectedCount = res.affected_applications?.length || 0;
      setSuccess(
        `Government Declaration Published! ${res.holiday.name} is now active. Automatically adjusted and refunded ${affectedCount} employee leave application(s).`
      );
      setIsGovtModalOpen(false);
      setGovtName('');
      setGovtDate('');
      setGovtUrl('');
      await loadData();
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to process government holiday declaration.');
    }
  };

  // Filtered holidays
  const filteredHolidays = holidays.filter((h) => {
    const matchesSearch = h.name.toLowerCase().includes(searchTerm.toLowerCase()) || h.holiday_date.includes(searchTerm);
    const matchesStatus =
      statusFilter === 'ALL' ||
      (statusFilter === 'CONFIRMED' && (h.confirmation_status === 'OFFICIALLY_CONFIRMED' || !h.confirmation_status)) ||
      (statusFilter === 'PREDICTED' && h.confirmation_status === 'PREDICTED');
    return matchesSearch && matchesStatus;
  });

  const getSourceBadge = (holiday: PublicHoliday) => {
    if (holiday.source_type === 'GOVERNMENT_ANNOUNCEMENT') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
          <ShieldCheck className="w-3 h-3" /> Govt Declaration
        </span>
      );
    }
    if (holiday.confirmation_status === 'OFFICIALLY_CONFIRMED' || holiday.source_type === 'EXTERNAL_API') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 border border-blue-200">
          <CheckCircle2 className="w-3 h-3" /> Confirmed
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
        <Sparkles className="w-3 h-3" /> Predicted Statutory
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Enterprise Public Holiday Management</h1>
          <p className="text-sm text-slate-500 mt-1">
            Autonomous multi-layer synchronization: Statutory 5-year generator, official government declaration monitor, and automated leave recalculation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {role === 'ADMIN' && (
            <>
              <button
                onClick={handleSyncAll}
                disabled={syncing}
                className="inline-flex items-center gap-2 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg shadow-sm transition disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing...' : 'Sync All Sources'}
              </button>
              <button
                onClick={() => setIsGovtModalOpen(true)}
                className="inline-flex items-center gap-2 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-lg shadow-sm transition"
              >
                <ShieldCheck className="w-4 h-4" />
                Record Govt Declaration
              </button>
              <button
                onClick={() => setIsModalOpen(true)}
                className="inline-flex items-center gap-2 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition"
              >
                <Plus className="w-4 h-4" />
                Add Holiday
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sync Engine Telemetry Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm flex items-center gap-4">
          <div className="h-10 w-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">Engine Status</div>
            <div className="text-base font-bold text-slate-800 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              {syncStatus?.engine_status || 'ONLINE (Active)'}
            </div>
          </div>
        </div>

        <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm flex items-center gap-4">
          <div className="h-10 w-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
            <Calendar className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">Rolling Window</div>
            <div className="text-base font-bold text-slate-800">
              {syncStatus?.rolling_years_covered || `${currentYear} - ${currentYear + 5}`}
            </div>
          </div>
        </div>

        <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm flex items-center gap-4">
          <div className="h-10 w-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">Total Tracked</div>
            <div className="text-base font-bold text-slate-800">
              {syncStatus?.total_holidays_count || holidays.length} Holidays
            </div>
          </div>
        </div>

        <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm flex items-center gap-4">
          <div className="h-10 w-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">Last Autonomous Sync</div>
            <div className="text-xs font-semibold text-slate-700 truncate max-w-[150px]">
              {syncStatus?.last_sync_time ? new Date(syncStatus.last_sync_time).toLocaleTimeString() : 'Automated on boot'}
            </div>
          </div>
        </div>
      </div>

      {/* Alerts */}
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 flex items-center gap-3 text-sm">
          <AlertCircle className="w-5 h-5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-700 flex items-center gap-3 text-sm">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="p-4 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Search holiday name or date..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center gap-3 w-full md:w-auto">
          <div className="flex items-center gap-2 text-sm text-slate-600">
            <Filter className="w-4 h-4 text-slate-400" />
            <span className="text-xs font-medium uppercase text-slate-400">Year:</span>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="ALL">All Rolling Years</option>
              {Array.from({ length: 6 }, (_, i) => currentYear + i).map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 text-sm text-slate-600">
            <span className="text-xs font-medium uppercase text-slate-400">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="CONFIRMED">Officially Confirmed</option>
              <option value="PREDICTED">Predicted (Statutory)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Holidays List Card */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-800">
            Calendar Holidays {selectedYear !== 'ALL' ? `(${selectedYear})` : ''}
          </h2>
          <span className="text-xs font-semibold px-2.5 py-1 bg-slate-100 text-slate-600 rounded-full">
            {filteredHolidays.length} entries
          </span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-slate-400 text-sm">Loading holiday records...</div>
        ) : filteredHolidays.length === 0 ? (
          <div className="p-12 text-center text-slate-400 text-sm">No holidays match your current filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase text-xs font-semibold">
                  <th className="px-6 py-3">Holiday Name</th>
                  <th className="px-6 py-3">Date</th>
                  <th className="px-6 py-3">Jurisdiction</th>
                  <th className="px-6 py-3">Confirmation Status</th>
                  <th className="px-6 py-3">Source & Authority</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredHolidays.map((h) => {
                  const holDate = new Date(h.holiday_date);
                  const formattedDate = holDate.toLocaleDateString('en-NG', {
                    weekday: 'short',
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  });

                  return (
                    <tr key={h.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-6 py-4 font-semibold text-slate-900">{h.name}</td>
                      <td className="px-6 py-4 font-medium text-slate-700 whitespace-nowrap">{formattedDate}</td>
                      <td className="px-6 py-4 text-xs font-medium text-slate-500">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                          {h.jurisdiction || 'NATIONAL (NG)'}
                        </span>
                      </td>
                      <td className="px-6 py-4">{getSourceBadge(h)}</td>
                      <td className="px-6 py-4 text-xs text-slate-500">
                        <div className="flex items-center gap-1.5">
                          <span>{h.source_details || 'Statutory calculation'}</span>
                          {h.official_announcement_url && (
                            <a
                              href={h.official_announcement_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-indigo-600 hover:text-indigo-800"
                              title="View official declaration document"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Government Declaration Rapid Ingestion */}
      {isGovtModalOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-emerald-700 font-bold text-lg">
                <ShieldCheck className="w-6 h-6" />
                <h3>Record Government Holiday Declaration</h3>
              </div>
              <button
                onClick={() => setIsGovtModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 rounded-lg p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              When an official Nigerian Government announcement is declared (e.g. Ministry of Interior press release), this autonomous pipeline creates the holiday, auto-publishes it without HR approval, and recalculates all affected employee leave balances.
            </p>

            <form onSubmit={handleGovtAnnouncement} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Holiday Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Eid-el-Kabir (Additional Declaration)"
                  value={govtName}
                  onChange={(e) => setGovtName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Declared Date</label>
                <input
                  type="date"
                  required
                  value={govtDate}
                  onChange={(e) => setGovtDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  Government Authority / Source
                </label>
                <select
                  value={govtAuthority}
                  onChange={(e) => setGovtAuthority(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="Federal Ministry of Interior">Federal Ministry of Interior</option>
                  <option value="Federal Government of Nigeria (Gazette)">Federal Government of Nigeria (Gazette)</option>
                  <option value="Presidency / State House">Presidency / State House</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  Official Circular / Gazette URL (Optional)
                </label>
                <input
                  type="url"
                  placeholder="https://interior.gov.ng/press-release/..."
                  value={govtUrl}
                  onChange={(e) => setGovtUrl(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="flex items-center gap-2 p-3 bg-emerald-50 rounded-lg border border-emerald-100">
                <input
                  type="checkbox"
                  id="auto_pub"
                  checked={govtAutoPublish}
                  onChange={(e) => setGovtAutoPublish(e.target.checked)}
                  className="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500"
                />
                <label htmlFor="auto_pub" className="text-xs font-medium text-emerald-900 cursor-pointer">
                  Auto-publish immediately and refund affected employee leaves (No HR Admin approval needed)
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setIsGovtModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-sm text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-semibold shadow-sm transition"
                >
                  Publish & Recalculate
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Manual Add Holiday */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-slate-900 text-lg">Add Custom Holiday</h3>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600 rounded-lg p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateManual} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Holiday Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Organization Founder's Day"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="recurring"
                  checked={isRecurring}
                  onChange={(e) => setIsRecurring(e.target.checked)}
                  className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500"
                />
                <label htmlFor="recurring" className="text-xs font-medium text-slate-700 cursor-pointer">
                  Annual recurring holiday
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-sm text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold shadow-sm transition"
                >
                  Save Holiday
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
