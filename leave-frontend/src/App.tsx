import React, { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Navbar } from './components/Navbar';
import { PasswordInput } from './components/PasswordInput';
import { Sidebar } from './components/Sidebar';
import type { NavPage } from './components/Sidebar';
import { LoginView } from './views/LoginView';
import { ForgotPasswordView } from './views/ForgotPasswordView';
import { ResetPasswordView } from './views/ResetPasswordView';
import { ProfileAndPasswordView } from './views/ProfileAndPasswordView';
import { DashboardView } from './views/DashboardView';
import { ApplyLeaveView } from './views/ApplyLeaveView';
import { MyLeaveView } from './views/MyLeaveView';
import { LeaveManagementView } from './views/LeaveManagementView';
import type { ManagementSubTab } from './views/LeaveManagementView';
import { authService, extractErrorMessage, leaveService } from './services/api';
import type { UserRole } from './types';

const MANAGEMENT_ROUTE_MAP: Record<ManagementSubTab, string> = {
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

const RoleGuard: React.FC<{ allowedRoles?: UserRole[]; children: React.ReactNode }> = ({
  allowedRoles,
  children,
}) => {
  const { role } = useAuth();
  if (allowedRoles && (!role || !allowedRoles.includes(role))) {
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
};

const getNavPageFromPath = (pathname: string): NavPage => {
  if (pathname.startsWith('/leave/apply')) return 'apply-leave';
  if (pathname.startsWith('/leave/')) return 'my-leave';
  if (pathname.startsWith('/management')) return 'leave-management';
  return 'dashboard';
};

const AppShell: React.FC = () => {
  const { user, role, refreshUser, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);

  // First-login forced password rotation state
  const [currPwd, setCurrPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [savingPwd, setSavingPwd] = useState(false);

  const handleForcedPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    if (newPwd !== confirmPwd) {
      setPwdError('New password and confirmation do not match.');
      return;
    }
    setSavingPwd(true);
    try {
      await authService.changePassword(currPwd, newPwd);
      setCurrPwd('');
      setNewPwd('');
      setConfirmPwd('');
      await refreshUser();
    } catch (err: any) {
      setPwdError(extractErrorMessage(err, 'Failed to update password.'));
    } finally {
      setSavingPwd(false);
    }
  };

  useEffect(() => {
    if (role === 'SUPERVISOR' || role === 'ADMIN') {
      const fetchApprovals = async () => {
        try {
          const list = await leaveService.getPendingApprovals();
          setPendingApprovalsCount(list.length);
        } catch {
          // ignore background polling errors
        }
      };
      fetchApprovals();
      const interval = setInterval(fetchApprovals, 30000);
      return () => clearInterval(interval);
    }
  }, [role, location.pathname]);

  const handleDashboardNavigate = (page: NavPage, tabHint?: string) => {
    if (page === 'apply-leave') {
      navigate('/leave/apply');
    } else if (page === 'my-leave') {
      navigate(tabHint === 'balances' ? '/leave/balance' : '/leave/my-requests');
    } else if (page === 'leave-management') {
      const targetTab = (tabHint as ManagementSubTab) || (role === 'CALL_CENTER' ? 'calendar' : 'approvals');
      navigate(MANAGEMENT_ROUTE_MAP[targetTab] || '/management/approvals');
    } else {
      navigate('/dashboard');
    }
  };

  const defaultMgmtPath = role === 'CALL_CENTER' ? '/management/calendar' : '/management/approvals';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 overflow-x-clip">
      <Navbar onToggleSidebar={() => setMobileMenuOpen(!mobileMenuOpen)} />

      <div className="flex min-w-0">
        <Sidebar
          currentPage={getNavPageFromPath(location.pathname)}
          onSelectPage={(page) => handleDashboardNavigate(page)}
          pendingApprovalsCount={pendingApprovalsCount}
          isOpenMobile={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <main className="flex-1 min-w-0 w-full lg:pl-64">
          <div className="mx-auto max-w-7xl px-4 py-6 sm:py-8 sm:px-6 lg:px-8 min-w-0">
            <Routes>
              <Route path="/" element={<Navigate to="/dashboard" replace />} />
              <Route path="/dashboard" element={<DashboardView onNavigate={handleDashboardNavigate} />} />
              <Route path="/leave/apply" element={<ApplyLeaveView onSuccess={() => navigate('/leave/my-requests')} />} />
              <Route
                path="/leave/my-requests"
                element={<MyLeaveView initialTab="applications" onNavigateToApply={() => navigate('/leave/apply')} />}
              />
              <Route
                path="/leave/balance"
                element={<MyLeaveView initialTab="balances" onNavigateToApply={() => navigate('/leave/apply')} />}
              />
              <Route path="/profile" element={<ProfileAndPasswordView mode="profile" />} />
              <Route path="/change-password" element={<ProfileAndPasswordView mode="change-password" />} />

              <Route path="/management" element={<Navigate to={defaultMgmtPath} replace />} />
              <Route
                path="/management/approvals"
                element={
                  <RoleGuard allowedRoles={['SUPERVISOR', 'ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="approvals"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route
                path="/management/calendar"
                element={
                  <LeaveManagementView
                    initialSubTab="calendar"
                    pendingCount={pendingApprovalsCount}
                    onPendingCountChange={setPendingApprovalsCount}
                  />
                }
              />
              <Route
                path="/management/coverage"
                element={
                  <RoleGuard allowedRoles={['SUPERVISOR', 'ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="coverage"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route
                path="/management/team-capacity"
                element={
                  <RoleGuard allowedRoles={['SUPERVISOR', 'ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="team-capacity"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route
                path="/management/employees"
                element={
                  <RoleGuard allowedRoles={['SUPERVISOR', 'ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="employees"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route
                path="/management/holidays"
                element={
                  <LeaveManagementView
                    initialSubTab="holidays"
                    pendingCount={pendingApprovalsCount}
                    onPendingCountChange={setPendingApprovalsCount}
                  />
                }
              />
              <Route
                path="/management/leave-types"
                element={
                  <RoleGuard allowedRoles={['ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="leave-types"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route
                path="/management/adjust-balance"
                element={
                  <RoleGuard allowedRoles={['SUPERVISOR', 'ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="adjust-balance"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route
                path="/management/quarterly-compliance"
                element={
                  <RoleGuard allowedRoles={['SUPERVISOR', 'ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="quarterly"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route
                path="/management/reports"
                element={
                  <RoleGuard allowedRoles={['SUPERVISOR', 'ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="reports"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route
                path="/management/audit-logs"
                element={
                  <RoleGuard allowedRoles={['ADMIN']}>
                    <LeaveManagementView
                      initialSubTab="audit-logs"
                      pendingCount={pendingApprovalsCount}
                      onPendingCountChange={setPendingApprovalsCount}
                    />
                  </RoleGuard>
                }
              />
              <Route path="/leave-management" element={<Navigate to="/management/approvals" replace />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </div>
        </main>
      </div>

      {user?.must_change_password && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Password Change Required</h2>
                <p className="text-xs text-slate-600 mt-1">
                  For security, you must replace your temporary password before accessing your workspace.
                </p>
              </div>
              {pwdError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                  {pwdError}
                </div>
              )}
              <form onSubmit={handleForcedPasswordChange} className="space-y-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Current Temporary Password</label>
                  <PasswordInput
                    wrapperClassName="mt-1"
                    required
                    value={currPwd}
                    onChange={(e) => setCurrPwd(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 uppercase">New Strong Password</label>
                  <PasswordInput
                    wrapperClassName="mt-1"
                    required
                    minLength={8}
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    placeholder="Min 10 chars, upper, lower, number, symbol"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Confirm New Password</label>
                  <PasswordInput
                    wrapperClassName="mt-1"
                    required
                    minLength={8}
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5"
                  />
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={logout}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Sign Out
                  </button>
                  <button
                    type="submit"
                    disabled={savingPwd}
                    className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {savingPwd ? 'Updating...' : 'Save New Password'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const AppContent: React.FC = () => {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-red-600 border-t-transparent" />
          <span className="text-sm font-semibold text-slate-600">Loading HBM Contact Center...</span>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/forgot-password" element={<ForgotPasswordView />} />
      <Route path="/reset-password" element={<ResetPasswordView />} />
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to="/dashboard" replace /> : <LoginView />}
      />
      <Route
        path="/*"
        element={isAuthenticated ? <AppShell /> : <Navigate to="/login" replace />}
      />
    </Routes>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
