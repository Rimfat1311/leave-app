import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, KeyRound, Mail, ShieldCheck, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PasswordInput } from '../components/PasswordInput';
import { authService, extractErrorMessage, leaveService } from '../services/api';
import type { Employee } from '../types';

interface ProfileAndPasswordViewProps {
  mode: 'profile' | 'change-password';
}

export const ProfileAndPasswordView: React.FC<ProfileAndPasswordViewProps> = ({ mode }) => {
  const { user, role } = useAuth();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [currPwd, setCurrPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    if (user?.employee_id) {
      leaveService
        .getEmployees()
        .then((list) => setEmployee(list.find((e) => e.id === user.employee_id) || null))
        .catch(() => {
          // Staff without directory permission still see basic account details
        });
    }
  }, [user?.employee_id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (newPwd.length < 8) {
      setMsg({ type: 'error', text: 'New password must be at least 8 characters long.' });
      return;
    }
    if (newPwd !== confirmPwd) {
      setMsg({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setSaving(true);
    try {
      const res = await authService.changePassword(currPwd, newPwd);
      setMsg({ type: 'success', text: res.message || 'Password updated successfully.' });
      setCurrPwd('');
      setNewPwd('');
      setConfirmPwd('');
    } catch (err: any) {
      setMsg({ type: 'error', text: extractErrorMessage(err, 'Failed to change password.') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            {mode === 'profile' ? 'My Account Profile' : 'Change Account Password'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {mode === 'profile'
              ? 'View your HBM Contact Center role, identity, and account security settings.'
              : 'Update your login password. Keep your HBM Contact Center account protected.'}
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-xl text-xs font-bold">
          <Link
            to="/profile"
            className={`px-3.5 py-1.5 rounded-lg transition ${
              mode === 'profile' ? 'bg-white text-red-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Profile
          </Link>
          <Link
            to="/change-password"
            className={`px-3.5 py-1.5 rounded-lg transition ${
              mode === 'change-password' ? 'bg-white text-red-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Change Password
          </Link>
        </div>
      </div>

      {mode === 'profile' ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-6 space-y-5 text-xs">
            <div className="flex items-center gap-4">
              <div className="h-14 w-14 rounded-full bg-red-600 text-white flex items-center justify-center text-xl font-black">
                {(user?.email || 'U').charAt(0).toUpperCase()}
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {employee ? `${employee.first_name} ${employee.last_name}` : user?.email}
                </h2>
                <p className="text-slate-500 flex items-center gap-1.5 mt-0.5">
                  <Mail className="h-3.5 w-3.5" />
                  <span>{user?.email}</span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">System Role</div>
                <div className="mt-1 font-bold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-red-600" />
                  <span>{role || 'STAFF'}</span>
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Employee Code</div>
                <div className="mt-1 font-mono font-bold text-slate-900 flex items-center gap-1.5">
                  <UserIcon className="h-4 w-4 text-slate-500" />
                  <span>{employee?.employee_code || user?.employee_id || 'Linked'}</span>
                </div>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <Link
                to="/change-password"
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 transition"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Update Password</span>
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden max-w-lg">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-6">
            {msg && (
              <div
                className={`mb-4 flex items-center gap-2 rounded-xl border p-3 text-xs font-medium ${
                  msg.type === 'error'
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                }`}
              >
                {msg.type === 'error' ? (
                  <AlertCircle className="h-4 w-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                )}
                <span>{msg.text}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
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
                <label className="font-semibold text-slate-700 uppercase">New Password</label>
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
              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-red-600 px-5 py-2.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {saving ? 'Updating...' : 'Save New Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
