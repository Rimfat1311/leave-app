import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, ChevronDown, KeyRound, LogOut, Mail, Menu, Moon, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PasswordInput } from './PasswordInput';
import { authService, leaveService } from '../services/api';
import type { NotificationItem } from '../types';

interface NavbarProps {
  onToggleSidebar: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({ onToggleSidebar }) => {
  const { user, role, logout } = useAuth();
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  // Change Password Modal State
  const [pwdModalOpen, setPwdModalOpen] = useState<boolean>(false);
  const [currPwd, setCurrPwd] = useState<string>('');
  const [newPwd, setNewPwd] = useState<string>('');
  const [confirmPwd, setConfirmPwd] = useState<string>('');
  const [pwdMsg, setPwdMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [savingPwd, setSavingPwd] = useState<boolean>(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    if (newPwd.length < 8) {
      setPwdMsg({ type: 'error', text: 'New password must be at least 8 characters.' });
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdMsg({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setSavingPwd(true);
    try {
      const res = await authService.changePassword(currPwd, newPwd);
      setPwdMsg({ type: 'success', text: res.message });
      setCurrPwd('');
      setNewPwd('');
      setConfirmPwd('');
      setTimeout(() => {
        setPwdModalOpen(false);
        setPwdMsg(null);
      }, 1200);
    } catch (err: any) {
      setPwdMsg({
        type: 'error',
        text: err.response?.data?.detail || 'Failed to update password.',
      });
    } finally {
      setSavingPwd(false);
    }
  };

  const fetchNotifications = async () => {
    try {
      const [list, count] = await Promise.all([
        leaveService.getMyNotifications(15),
        leaveService.getUnreadNotificationCount(),
      ]);
      setNotifications(list);
      setUnreadCount(count);
    } catch {
      // Ignore silent polling errors
    }
  };

  useEffect(() => {
    if (user) {
      fetchNotifications();
      const interval = setInterval(fetchNotifications, 30000);
      return () => clearInterval(interval);
    }
  }, [user]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleMarkRead = async (id: string) => {
    try {
      await leaveService.markNotificationRead(id);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await leaveService.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  const getRoleDisplayName = (r?: string | null) => {
    switch (r) {
      case 'ADMIN':
        return 'HR Admin / Dept Manager';
      case 'SUPERVISOR':
        return 'Team Supervisor';
      case 'CALL_CENTER':
        return 'CX Staff Agent';
      default:
        return 'CX Staff';
    }
  };

  const getInitial = () => {
    if (!user?.email) return 'U';
    return user.email.charAt(0).toUpperCase();
  };

  const getUserDisplayName = () => {
    if (!user?.email) return 'User';
    const namePart = user.email.split('@')[0];
    return namePart.charAt(0).toUpperCase() + namePart.slice(1);
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-6 shadow-sm">
      {/* Left: Brand & Sidebar Toggle */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          onClick={onToggleSidebar}
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 focus:outline-none lg:hidden shrink-0"
          title="Toggle Navigation"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          {/* Red brand icon */}
          <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-full bg-red-600 text-white shadow-sm ring-2 ring-red-100">
            <svg
              className="h-4 w-4 sm:h-5 sm:w-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-sm sm:text-lg font-bold tracking-tight text-slate-900 leading-tight truncate">
              HBM Contact Center
            </span>
            <span className="text-[10px] sm:text-xs font-medium text-slate-600 truncate">
              CX Leave Management System
            </span>
          </div>
        </div>
      </div>

      {/* Right: Controls & User Profile & Logout */}
      <div className="flex items-center gap-1.5 sm:gap-4 shrink-0">
        {/* Dark mode button placeholder */}
        <button
          type="button"
          className="rounded-full p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition"
          title="Toggle Theme"
        >
          <Moon className="h-5 w-5" />
        </button>

        {/* Notifications */}
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => {
              setDropdownOpen(!dropdownOpen);
              if (!dropdownOpen) fetchNotifications();
            }}
            className="relative rounded-full p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition"
            title="Notifications"
          >
            <Bell className="h-5 w-5" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white ring-2 ring-white">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {dropdownOpen && (
            <div className="absolute right-0 mt-2 w-72 sm:w-96 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white shadow-xl z-50 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 bg-slate-50/70">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900">Notifications</span>
                  {unreadCount > 0 && (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                      {unreadCount} unread
                    </span>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    onClick={handleMarkAllRead}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span>Mark all read</span>
                  </button>
                )}
              </div>

              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                {notifications.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No notifications yet.
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => {
                        if (!n.is_read) handleMarkRead(n.id);
                        if (n.link_url) {
                          setDropdownOpen(false);
                          navigate(n.link_url === '/leave-management' ? '/management/approvals' : n.link_url);
                        }
                      }}
                      className={`p-3.5 text-xs transition cursor-pointer ${
                        n.is_read ? 'bg-white hover:bg-slate-50' : 'bg-red-50/40 hover:bg-red-50/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className={`font-bold ${n.is_read ? 'text-slate-800' : 'text-slate-950'}`}>
                          {n.title}
                        </span>
                        {!n.is_read && (
                          <span className="mt-1 h-2 w-2 rounded-full bg-red-600 shrink-0" />
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">{n.message}</p>
                      <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                        <span>{new Date(n.created_at).toLocaleString()}</span>
                        {n.email_sent && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Mail className="h-3 w-3" />
                            Email dispatched
                          </span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <div className="h-6 w-px bg-slate-200 hidden sm:block" />

        {/* User Identity Pill & Profile/Change Password Links */}
        <Link
          to="/profile"
          title="My Profile"
          className="hidden sm:flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition"
        >
          <span>Profile</span>
        </Link>
        <button
          type="button"
          onClick={() => {
            setPwdMsg(null);
            setPwdModalOpen(true);
          }}
          title="Change Password"
          className="flex items-center gap-3 rounded-xl px-2 py-1 hover:bg-slate-50 transition"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-red-600 text-white font-semibold text-sm shadow-sm">
            {getInitial()}
          </div>
          <div className="hidden md:flex flex-col text-left">
            <span className="text-sm font-semibold text-slate-800 leading-tight">
              {getUserDisplayName()}
            </span>
            <span className="text-xs text-slate-600 font-medium capitalize">
              {getRoleDisplayName(role)}
            </span>
          </div>
          <KeyRound className="h-4 w-4 text-slate-500 hidden md:block" />
          <ChevronDown className="h-4 w-4 text-slate-400 hidden md:block" />
        </button>

        {/* Red Logout Button */}
        <button
          onClick={logout}
          className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-red-700 active:scale-95 transition"
        >
          <LogOut className="h-4 w-4" />
          <span className="hidden sm:inline">Logout</span>
        </button>
      </div>

      {/* MODAL: CHANGE PASSWORD */}
      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
            <div className="p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Change Account Password</h3>
                  <p className="text-xs text-slate-500">{user?.email}</p>
                </div>
                <button
                  onClick={() => setPwdModalOpen(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {pwdMsg && (
                <div
                  className={`mt-4 rounded-xl border p-3 text-xs font-medium ${
                    pwdMsg.type === 'error'
                      ? 'border-red-200 bg-red-50 text-red-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {pwdMsg.text}
                </div>
              )}

              <form onSubmit={handleChangePassword} className="mt-4 space-y-3 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 uppercase">Current Password</label>
                  <PasswordInput
                    wrapperClassName="mt-1"
                    required
                    value={currPwd}
                    onChange={(e) => setCurrPwd(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 uppercase">New Password (min 8 chars)</label>
                  <PasswordInput
                    wrapperClassName="mt-1"
                    required
                    minLength={8}
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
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
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setPwdModalOpen(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingPwd}
                    className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {savingPwd ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
