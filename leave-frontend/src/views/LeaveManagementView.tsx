import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle,
  CheckSquare,
  Flag,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { AdminQuarterlyComplianceTab } from '../components/AdminQuarterlyComplianceTab';
import { AdminApprovalsTab } from '../components/admin/AdminApprovalsTab';
import { AdminCalendarTab } from '../components/admin/AdminCalendarTab';
import { AdminTeamCapacityTab } from '../components/admin/AdminTeamCapacityTab';
import { AdminEmployeesTab } from '../components/admin/AdminEmployeesTab';
import { AdminHolidaysTab } from '../components/admin/AdminHolidaysTab';
import { AdminLeaveTypesTab } from '../components/admin/AdminLeaveTypesTab';
import { AdminBalanceAdjustmentsTab } from '../components/admin/AdminBalanceAdjustmentsTab';
import { AdminReportsTab } from '../components/admin/AdminReportsTab';
import { AdminAuditLogsTab } from '../components/admin/AdminAuditLogsTab';
import { AdminCoverageTab } from '../components/admin/AdminCoverageTab';

export type ManagementSubTab =
  | 'approvals'
  | 'calendar'
  | 'coverage'
  | 'team-capacity'
  | 'employees'
  | 'holidays'
  | 'leave-types'
  | 'adjust-balance'
  | 'quarterly'
  | 'reports'
  | 'audit-logs';

const TAB_ROUTES: Record<ManagementSubTab, string> = {
  approvals: '/management/approvals',
  calendar: '/management/calendar',
  coverage: '/management/coverage',
  'team-capacity': '/management/team-capacity',
  employees: '/management/employees',
  holidays: '/management/holidays',
  'leave-types': '/management/leave-types',
  'adjust-balance': '/management/adjust-balance',
  quarterly: '/management/quarterly-compliance',
  reports: '/management/reports',
  'audit-logs': '/management/audit-logs',
};

interface LeaveManagementViewProps {
  initialSubTab?: ManagementSubTab;
  pendingCount?: number;
  onPendingCountChange?: (count: number) => void;
}

export const LeaveManagementView: React.FC<LeaveManagementViewProps> = ({
  initialSubTab = 'approvals',
  pendingCount = 0,
  onPendingCountChange,
}) => {
  const { role } = useAuth();
  const navigate = useNavigate();
  const isAdmin = role === 'ADMIN';
  const isSupervisorOrAdmin = role === 'SUPERVISOR' || role === 'ADMIN';

  const activeTab: ManagementSubTab =
    !isSupervisorOrAdmin && initialSubTab === 'approvals' ? 'calendar' : initialSubTab;

  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [statusMsg, setStatusMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const selectTab = (tab: ManagementSubTab) => {
    setStatusMsg(null);
    navigate(TAB_ROUTES[tab]);
  };

  return (
    <div className="space-y-6 w-full min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">Leave Management</h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Role-based administration workspace for leave approvals, team coverage, policies, and audit logs.
          </p>
        </div>

        <button
          onClick={() => setRefreshTrigger((n) => n + 1)}
          className="self-start sm:self-auto shrink-0 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-95 transition"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh Data</span>
        </button>
      </div>

      {statusMsg && (
        <div
          className={`flex items-center gap-2.5 rounded-xl border p-4 text-xs font-medium break-words ${
            statusMsg.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {statusMsg.type === 'error' ? (
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
          ) : (
            <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0" />
          )}
          <span className="min-w-0">{statusMsg.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3">
        {isSupervisorOrAdmin && (
          <button
            onClick={() => selectTab('approvals')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'approvals' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <CheckSquare className="h-4 w-4" />
            <span>Approvals</span>
            {pendingCount > 0 && (
              <span
                className={`ml-1 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                  activeTab === 'approvals' ? 'bg-white text-red-600' : 'bg-red-600 text-white'
                }`}
              >
                {pendingCount}
              </span>
            )}
          </button>
        )}

        <button
          onClick={() => selectTab('calendar')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
            activeTab === 'calendar' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Calendar className="h-4 w-4" />
          <span>Team Schedule</span>
        </button>

        {isSupervisorOrAdmin && (
          <button
            onClick={() => selectTab('coverage')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'coverage'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Users className="h-4 w-4" />
            <span>Coverage & Handover</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => selectTab('team-capacity')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'team-capacity'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ShieldAlert className="h-4 w-4" />
            <span>Team Capacity</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => selectTab('employees')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'employees' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Users className="h-4 w-4" />
            <span>Team Directory</span>
          </button>
        )}

        <button
          onClick={() => selectTab('holidays')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
            activeTab === 'holidays' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Flag className="h-4 w-4" />
          <span>Public Holidays</span>
        </button>

        {isAdmin && (
          <button
            onClick={() => selectTab('leave-types')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'leave-types' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Leave Policies</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => selectTab('adjust-balance')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'adjust-balance'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Scale className="h-4 w-4" />
            <span>Balance Adjustments</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => selectTab('quarterly')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'quarterly' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Quarterly Compliance</span>
          </button>
        )}

        {isSupervisorOrAdmin && (
          <button
            onClick={() => selectTab('reports')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'reports' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BarChart3 className="h-4 w-4" />
            <span>Utilization Reports</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => selectTab('audit-logs')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition shrink-0 ${
              activeTab === 'audit-logs' ? 'bg-red-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            <span>Audit Trail</span>
          </button>
        )}
      </div>

      {activeTab === 'approvals' && isSupervisorOrAdmin && (
        <AdminApprovalsTab
          refreshTrigger={refreshTrigger}
          onStatusMsg={setStatusMsg}
          onPendingCountChange={onPendingCountChange}
        />
      )}
      {activeTab === 'calendar' && <AdminCalendarTab refreshTrigger={refreshTrigger} />}
      {activeTab === 'coverage' && isSupervisorOrAdmin && (
        <AdminCoverageTab refreshTrigger={refreshTrigger} onStatusMsg={setStatusMsg} />
      )}
      {activeTab === 'team-capacity' && isSupervisorOrAdmin && (
        <AdminTeamCapacityTab
          isAdmin={isAdmin}
          refreshTrigger={refreshTrigger}
          onStatusMsg={setStatusMsg}
        />
      )}
      {activeTab === 'employees' && isSupervisorOrAdmin && (
        <AdminEmployeesTab
          isAdmin={isAdmin}
          refreshTrigger={refreshTrigger}
          onStatusMsg={setStatusMsg}
        />
      )}
      {activeTab === 'holidays' && (
        <AdminHolidaysTab isAdmin={isAdmin} refreshTrigger={refreshTrigger} onStatusMsg={setStatusMsg} />
      )}
      {activeTab === 'leave-types' && isAdmin && <AdminLeaveTypesTab refreshTrigger={refreshTrigger} />}
      {activeTab === 'adjust-balance' && isSupervisorOrAdmin && (
        <AdminBalanceAdjustmentsTab
          isAdmin={isAdmin}
          refreshTrigger={refreshTrigger}
          onStatusMsg={setStatusMsg}
        />
      )}
      {activeTab === 'quarterly' && isSupervisorOrAdmin && (
        <AdminQuarterlyComplianceTab isAdmin={isAdmin} />
      )}
      {activeTab === 'reports' && isSupervisorOrAdmin && <AdminReportsTab refreshTrigger={refreshTrigger} />}
      {activeTab === 'audit-logs' && isAdmin && <AdminAuditLogsTab refreshTrigger={refreshTrigger} />}
    </div>
  );
};
