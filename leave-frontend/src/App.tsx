import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Navbar } from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import type { NavPage } from './components/Sidebar';
import { LoginView } from './views/LoginView';
import { DashboardView } from './views/DashboardView';
import { ApplyLeaveView } from './views/ApplyLeaveView';
import { MyLeaveView } from './views/MyLeaveView';
import { LeaveManagementView } from './views/LeaveManagementView';
import type { ManagementSubTab } from './views/LeaveManagementView';
import { authService, extractErrorMessage, leaveService } from './services/api';

const AppContent: React.FC = () => {
  const { user, isAuthenticated, isLoading, role, refreshUser, logout } = useAuth();
  const [currentPage, setCurrentPage] = useState<NavPage>('dashboard');
  const [managementSubTab, setManagementSubTab] = useState<ManagementSubTab>('approvals');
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
    if (isAuthenticated && (role === 'SUPERVISOR' || role === 'ADMIN')) {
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
  }, [isAuthenticated, role, currentPage]);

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

  if (!isAuthenticated) {
    return <LoginView />;
  }

  const handleDashboardNavigate = (page: NavPage, tabHint?: string) => {
    if (page === 'leave-management' && tabHint) {
      setManagementSubTab(tabHint as ManagementSubTab);
    }
    setCurrentPage(page);
  };

  const renderActivePage = () => {
    switch (currentPage) {
      case 'dashboard':
        return <DashboardView onNavigate={handleDashboardNavigate} />;
      case 'apply-leave':
        return <ApplyLeaveView onSuccess={() => setCurrentPage('my-leave')} />;
      case 'my-leave':
        return <MyLeaveView onNavigateToApply={() => setCurrentPage('apply-leave')} />;
      case 'leave-management':
        return <LeaveManagementView key={managementSubTab} initialSubTab={managementSubTab} />;
      default:
        return <DashboardView onNavigate={handleDashboardNavigate} />;
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 overflow-x-clip">
      <Navbar onToggleSidebar={() => setMobileMenuOpen(!mobileMenuOpen)} />

      <div className="flex min-w-0">
        <Sidebar
          currentPage={currentPage}
          onSelectPage={(page) => {
            if (page === 'leave-management') {
              // Reset to approvals for privileged, calendar for staff
              setManagementSubTab(role === 'CALL_CENTER' ? 'calendar' : 'approvals');
            }
            setCurrentPage(page);
          }}
          pendingApprovalsCount={pendingApprovalsCount}
          isOpenMobile={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 w-full lg:pl-64">
          <div className="mx-auto max-w-7xl px-4 py-6 sm:py-8 sm:px-6 lg:px-8 min-w-0">
            {renderActivePage()}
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
                  <input
                    type="password"
                    required
                    value={currPwd}
                    onChange={(e) => setCurrPwd(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 uppercase">New Strong Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    placeholder="Min 10 chars, upper, lower, number, symbol"
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Confirm New Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    className="w-full mt-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5"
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

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
