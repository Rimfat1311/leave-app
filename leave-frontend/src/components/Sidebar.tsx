import React from 'react';
import {
  CalendarPlus,
  FileText,
  LayoutDashboard,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export type NavPage = 'dashboard' | 'apply-leave' | 'my-leave' | 'leave-management';

interface SidebarProps {
  currentPage: NavPage;
  onSelectPage: (page: NavPage) => void;
  pendingApprovalsCount?: number;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentPage,
  onSelectPage,
  pendingApprovalsCount = 0,
  isOpenMobile,
  onCloseMobile,
}) => {
  const { user, role } = useAuth();

  const isSupervisorOrAdmin = role === 'SUPERVISOR' || role === 'ADMIN';

  interface NavItem {
    id: NavPage;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    description: string;
  }

  // EXACTLY 4 MAIN PAGES
  const navItems: NavItem[] = [
    {
      id: 'dashboard',
      label: 'Leave Dashboard',
      icon: <LayoutDashboard className="h-5 w-5" />,
      description: 'Overview & leave stats',
    },
    {
      id: 'apply-leave',
      label: 'Apply for Leave',
      icon: <CalendarPlus className="h-5 w-5" />,
      description: 'New leave application',
    },
    {
      id: 'my-leave',
      label: 'My Leave',
      icon: <FileText className="h-5 w-5" />,
      description: 'Applications & balances',
    },
    {
      id: 'leave-management',
      label: 'Leave Management',
      icon: <ShieldCheck className="h-5 w-5" />,
      badge: isSupervisorOrAdmin && pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined,
      description: 'Approvals & administration',
    },
  ];

  const getRoleDisplayName = (r?: string | null) => {
    switch (r) {
      case 'ADMIN':
        return 'HR ADMIN';
      case 'SUPERVISOR':
        return 'SUPERVISOR';
      case 'CALL_CENTER':
        return 'CX STAFF';
      default:
        return 'STAFF';
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white py-4 overflow-y-auto">
      <div>
        <div className="px-4 mb-3 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
          Leave System
        </div>
        <nav className="space-y-1">
          {navItems.map((item) => {
            const isActive = currentPage === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  onSelectPage(item.id);
                  onCloseMobile();
                }}
                className={`relative flex w-full items-center justify-between px-4 py-3 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-red-50 text-red-600 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {/* Left red active indicator bar matching the reference screenshot */}
                {isActive && (
                  <span className="absolute left-0 top-0 bottom-0 w-1 bg-red-600 rounded-r" />
                )}

                <div className="flex items-center gap-3">
                  <span className={isActive ? 'text-red-600' : 'text-slate-500'}>
                    {item.icon}
                  </span>
                  <div className="text-left">
                    <div className="leading-tight">{item.label}</div>
                  </div>
                </div>

                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="ml-auto inline-flex items-center rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white shadow-sm">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Profile Footer matching the screenshot */}
      <div className="mt-auto border-t border-slate-200 px-5 pt-4">
        <div className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">
          ROLE: {getRoleDisplayName(role)}
        </div>
        <div className="mt-0.5 text-sm font-bold text-slate-800 truncate">
          {user?.email ? user.email.split('@')[0].toUpperCase() : 'USER'}
        </div>
        <div className="text-xs text-slate-500 truncate">{user?.email}</div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:pt-16 border-r border-slate-200 bg-white z-20">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Backdrop */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm lg:hidden transition-opacity"
          onClick={onCloseMobile}
        />
      )}

      {/* Mobile Drawer */}
      <div
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-white shadow-xl transform transition-transform duration-200 ease-in-out lg:hidden ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {sidebarContent}
      </div>
    </>
  );
};
