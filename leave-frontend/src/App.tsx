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
import { leaveService } from './services/api';

const AppContent: React.FC = () => {
  const { isAuthenticated, isLoading, role } = useAuth();
  const [currentPage, setCurrentPage] = useState<NavPage>('dashboard');
  const [managementSubTab, setManagementSubTab] = useState<ManagementSubTab>('approvals');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);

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
