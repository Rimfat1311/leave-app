import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { LoginView } from '../views/LoginView';
import { ForgotPasswordView } from '../views/ForgotPasswordView';
import { ResetPasswordView } from '../views/ResetPasswordView';
import { AppContent } from '../App';

const mockUseAuth = vi.fn();
vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    authService: {
      login: vi.fn(),
      getMe: vi.fn(),
      changePassword: vi.fn(),
      forgotPassword: vi.fn(),
      validateResetToken: vi.fn(),
      resetPassword: vi.fn(),
    },
    leaveService: {
      ...actual.leaveService,
      getMyBalances: vi.fn().mockResolvedValue([]),
      getMyApplications: vi.fn().mockResolvedValue([]),
      getPublicHolidays: vi.fn().mockResolvedValue([]),
      getTeamOperationalCoverage: vi.fn().mockResolvedValue([]),
      getPendingApprovals: vi.fn().mockResolvedValue([]),
      getMyNotifications: vi.fn().mockResolvedValue([]),
      getUnreadNotificationCount: vi.fn().mockResolvedValue(0),
    },
  };
});

import { authService } from '../services/api';

describe('Authentication, Password Recovery, and Administrative RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders employee login form, handles error state, and authenticates credentials', async () => {
    const loginMock = vi
      .fn()
      .mockRejectedValueOnce({ response: { data: { detail: 'Incorrect email or password' } } })
      .mockResolvedValueOnce(undefined);

    mockUseAuth.mockReturnValue({
      login: loginMock,
      isAuthenticated: false,
      isLoading: false,
      user: null,
      role: null,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LoginView />
      </MemoryRouter>
    );

    expect(screen.getByText(/Forgot password\?/i)).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('name@cxsystem.com'), 'agent@hbm.com');
    await user.type(screen.getByPlaceholderText('••••••••'), 'WrongPass123!');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));

    expect(await screen.findByText('Incorrect email or password')).toBeInTheDocument();

    await user.clear(screen.getByPlaceholderText('••••••••'));
    await user.type(screen.getByPlaceholderText('••••••••'), 'StrongPass#123');
    await user.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => expect(loginMock).toHaveBeenCalledWith('agent@hbm.com', 'StrongPass#123'));
  });

  it('completes Forgot Password request and displays confirmation message', async () => {
    vi.mocked(authService.forgotPassword).mockResolvedValueOnce({
      message: 'If an account exists for that email address, a password reset link has been sent.',
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ForgotPasswordView />
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/Email Address/i), 'staff@hbm.com');
    await user.click(screen.getByRole('button', { name: /Send Reset Link/i }));

    expect(await screen.findByText(/Check your email/i)).toBeInTheDocument();
    expect(authService.forgotPassword).toHaveBeenCalledWith('staff@hbm.com');
  });

  it('handles expired reset token and valid password reset confirmation', async () => {
    vi.mocked(authService.validateResetToken).mockRejectedValueOnce({
      response: { data: { detail: 'This password reset link is invalid or has expired.' } },
    });

    render(
      <MemoryRouter initialEntries={['/reset-password?token=expired-token-value-12345']}>
        <ResetPasswordView />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Expired or Invalid Reset Link/i)).toBeInTheDocument();

    vi.mocked(authService.validateResetToken).mockResolvedValueOnce({ valid: true });
    vi.mocked(authService.resetPassword).mockResolvedValueOnce({
      message: 'Password has been reset successfully.',
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/reset-password?token=valid-token-value-12345']}>
        <ResetPasswordView />
      </MemoryRouter>
    );

    const newPwdInput = await screen.findByLabelText(/^New Password$/i);
    const confirmInput = screen.getByLabelText(/^Confirm New Password$/i);
    await user.type(newPwdInput, 'UpdatedPass#987');
    await user.type(confirmInput, 'UpdatedPass#987');
    await user.click(screen.getByRole('button', { name: /Save New Password/i }));

    expect(await screen.findByText(/Password Reset Successful/i)).toBeInTheDocument();
    expect(authService.resetPassword).toHaveBeenCalledWith('valid-token-value-12345', 'UpdatedPass#987');
  });

  it('enforces administrative RBAC by redirecting CALL_CENTER away from /management/audit-logs', async () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'u1',
        email: 'agent@hbm.com',
        role: 'CALL_CENTER',
        is_active: true,
        must_change_password: false,
        employee_id: 'e1',
      },
      role: 'CALL_CENTER',
      isAuthenticated: true,
      isLoading: false,
      refreshUser: vi.fn(),
      logout: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/management/audit-logs']}>
        <AppContent />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Welcome back, agent/i)).toBeInTheDocument();
    expect(screen.queryByText(/System Audit Trail/i)).not.toBeInTheDocument();
  });
});
