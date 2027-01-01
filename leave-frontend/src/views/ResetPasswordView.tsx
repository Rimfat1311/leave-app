import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Lock, ShieldAlert } from 'lucide-react';
import { PasswordInput } from '../components/PasswordInput';
import { authService, extractErrorMessage } from '../services/api';

export const ResetPasswordView: React.FC = () => {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();

  const [checking, setChecking] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState(false);

  useEffect(() => {
    const check = async () => {
      if (!token) {
        setTokenValid(false);
        setTokenError('No password reset token was provided.');
        setChecking(false);
        return;
      }
      try {
        await authService.validateResetToken(token);
        setTokenValid(true);
      } catch (err: any) {
        setTokenValid(false);
        setTokenError(
          extractErrorMessage(err, 'This password reset link is invalid, expired, or has already been used.')
        );
      } finally {
        setChecking(false);
      }
    };
    check();
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (newPassword !== confirmPassword) {
      setSubmitError('New password and confirmation do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await authService.resetPassword(token, newPassword);
      setResetSuccess(true);
    } catch (err: any) {
      setSubmitError(extractErrorMessage(err, 'Failed to reset password.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-red-600 text-white shadow-md ring-4 ring-red-100 mb-4">
            <Lock className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">HBM Contact Center</h1>
          <p className="text-sm font-medium text-slate-600 mt-1">Reset Account Password</p>
        </div>

        <div className="relative bg-white rounded-2xl border border-slate-200/80 shadow-md overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-red-600 via-purple-600 to-indigo-600" />
          <div className="p-8">
            {checking ? (
              <div className="py-6 text-center space-y-3">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-red-600 border-t-transparent mx-auto" />
                <p className="text-xs font-semibold text-slate-600">Verifying reset link...</p>
              </div>
            ) : resetSuccess ? (
              <div className="space-y-4 text-center">
                <CheckCircle2 className="h-12 w-12 text-emerald-600 mx-auto" />
                <h2 className="text-lg font-bold text-slate-900">Password Reset Successful</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Your password has been updated and previous active sessions have been signed out for security.
                </p>
                <div className="pt-2">
                  <Link
                    to="/login"
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-red-700 transition"
                  >
                    <span>Sign In with New Password</span>
                  </Link>
                </div>
              </div>
            ) : !tokenValid ? (
              <div className="space-y-4 text-center">
                <ShieldAlert className="h-12 w-12 text-red-600 mx-auto" />
                <h2 className="text-lg font-bold text-slate-900">Expired or Invalid Reset Link</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {tokenError || 'This password reset link is invalid or has expired.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <Link
                    to="/forgot-password"
                    className="inline-flex items-center justify-center rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 transition"
                  >
                    Request New Reset Link
                  </Link>
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Sign In</span>
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <h2 className="text-lg font-bold text-slate-800">Set a New Password</h2>
                <p className="text-xs text-slate-600 mb-5 mt-1">
                  Use at least 8 characters (10+ with uppercase, lowercase, number, and symbol in production).
                </p>

                {submitError && (
                  <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-700">
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                    <span>{submitError}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="reset-new-password"
                      className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
                    >
                      New Password
                    </label>
                    <PasswordInput
                      id="reset-new-password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2.5 px-3.5 text-sm text-slate-900 focus:border-red-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 transition"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reset-confirm-password"
                      className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
                    >
                      Confirm New Password
                    </label>
                    <PasswordInput
                      id="reset-confirm-password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="block w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2.5 px-3.5 text-sm text-slate-900 focus:border-red-600 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 transition"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full items-center justify-center rounded-xl bg-red-600 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-50 transition"
                  >
                    {submitting ? 'Resetting Password...' : 'Save New Password'}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
