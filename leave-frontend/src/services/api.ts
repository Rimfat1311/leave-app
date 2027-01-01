import axios from 'axios';
import type {
  ApplicationDocument,
  AuditLog,
  CapacityCheckResult,
  CapacityForecastReport,
  CoverageDashboardSummary,
  CoverageStatus,
  Employee,
  ExecutiveIntelligenceResponse,
  HolidaySyncStatus,
  LeaveApplication,
  LeaveBalance,
  LeaveCoverageItem,
  LeaveType,
  LeaveUtilizationReport,
  NotificationItem,
  PublicHoliday,
  Team,
  TeamCoverageSummary,
  User,
  UserRole,
} from '../types';

const configuredBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const API_BASE_URL =
  configuredBaseUrl || (import.meta.env.DEV ? 'http://localhost:8000/api/v1' : '');

if (!API_BASE_URL && import.meta.env.PROD) {
  console.error(
    'VITE_API_BASE_URL is not configured for production. Set it in your Vercel environment variables.'
  );
}

export const extractErrorMessage = (err: any, fallback: string): string => {
  const detail = err?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d: any) => {
        const field = Array.isArray(d?.loc) ? d.loc.slice(1).join('.') : '';
        return field ? `${field}: ${d?.msg || 'Invalid value'}` : (d?.msg || 'Validation error');
      })
      .join('; ');
  }
  return fallback;
};

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
});

apiClient.interceptors.request.use((config) => {
  if (!API_BASE_URL && import.meta.env.PROD) {
    return Promise.reject(
      new Error('VITE_API_BASE_URL is not configured for production deployment.')
    );
  }
  const token = localStorage.getItem('cx_leave_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const isAuthRoute =
      originalRequest?.url?.includes('/auth/login') ||
      originalRequest?.url?.includes('/auth/refresh-token');

    if (error.response?.status === 401 && !isAuthRoute && !originalRequest?._retry) {
      originalRequest._retry = true;
      const storedRefresh = localStorage.getItem('cx_leave_refresh_token');
      if (storedRefresh) {
        try {
          if (!refreshPromise) {
            refreshPromise = axios
              .post<{ access_token: string; refresh_token: string }>(
                `${API_BASE_URL}/auth/refresh-token`,
                { refresh_token: storedRefresh }
              )
              .then((res) => {
                localStorage.setItem('cx_leave_token', res.data.access_token);
                if (res.data.refresh_token) {
                  localStorage.setItem('cx_leave_refresh_token', res.data.refresh_token);
                }
                return res.data.access_token;
              })
              .catch(() => null)
              .finally(() => {
                refreshPromise = null;
              });
          }
          const newToken = await refreshPromise;
          if (newToken) {
            originalRequest.headers.Authorization = `Bearer ${newToken}`;
            return apiClient(originalRequest);
          }
        } catch {
          // fall through to clear tokens
        }
      }

      localStorage.removeItem('cx_leave_token');
      localStorage.removeItem('cx_leave_refresh_token');
      localStorage.removeItem('cx_leave_user');
      window.dispatchEvent(new CustomEvent('cx-auth-expired'));
    }
    return Promise.reject(error);
  }
);

export const authService = {
  async login(email: string, password: string): Promise<{ access_token: string; refresh_token: string; role: UserRole }> {
    const params = new URLSearchParams();
    params.append('username', email);
    params.append('password', password);

    const res = await apiClient.post('/auth/login', params, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    return res.data;
  },

  async getMe(): Promise<User> {
    const res = await apiClient.get<User>('/auth/me');
    return res.data;
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<{ message: string }> {
    const res = await apiClient.post<{ message: string }>('/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
    });
    return res.data;
  },

  async forgotPassword(email: string): Promise<{ message: string }> {
    const res = await apiClient.post<{ message: string }>('/auth/forgot-password', { email });
    return res.data;
  },

  async validateResetToken(token: string): Promise<{ valid: boolean; expires_at?: string | null }> {
    const res = await apiClient.get<{ valid: boolean; expires_at?: string | null }>('/auth/reset-password/validate', {
      params: { token },
    });
    return res.data;
  },

  async resetPassword(token: string, newPassword: string): Promise<{ message: string }> {
    const res = await apiClient.post<{ message: string }>('/auth/reset-password', {
      token,
      new_password: newPassword,
    });
    return res.data;
  },
};

export const leaveService = {
  async getLeaveTypes(): Promise<LeaveType[]> {
    const res = await apiClient.get<LeaveType[]>('/leave-types');
    return res.data;
  },

  async createLeaveType(data: Partial<LeaveType>): Promise<LeaveType> {
    const res = await apiClient.post<LeaveType>('/leave-types', data);
    return res.data;
  },

  async getMyBalances(year?: number): Promise<LeaveBalance[]> {
    const res = await apiClient.get<LeaveBalance[]>('/balances/my-balances', {
      params: year ? { year } : {},
    });
    return res.data;
  },

  async getEmployeeBalances(employeeId: string, year?: number): Promise<LeaveBalance[]> {
    const res = await apiClient.get<LeaveBalance[]>(`/balances/employee/${employeeId}`, {
      params: year ? { year } : {},
    });
    return res.data;
  },

  async adjustBalance(data: {
    employee_id: string;
    leave_type_id: string;
    year: number;
    days: number;
    reason: string;
  }): Promise<{ message: string; new_remaining: number }> {
    const res = await apiClient.post('/balances/adjust', data);
    return res.data;
  },

  async allocateBalances(data: {
    employee_id?: string;
    year?: number;
    leave_type_id?: string;
  }): Promise<{ message: string; allocated_count: number; year: number; balances: LeaveBalance[] }> {
    const res = await apiClient.post('/balances/allocate', data);
    return res.data;
  },

  async calculateWorkingDays(startDate: string, endDate: string): Promise<number> {
    const res = await apiClient.post<{ business_days: number }>('/leave-applications/calculate-days', {
      start_date: startDate,
      end_date: endDate,
    });
    return res.data.business_days;
  },

  async submitApplication(data: {
    leave_type_id: string;
    start_date: string;
    end_date: string;
    reason: string;
    is_deferred_leave?: boolean;
    deferred_ledger_id?: string | null;
  }): Promise<LeaveApplication> {
    const res = await apiClient.post<LeaveApplication>('/leave-applications', data);
    return res.data;
  },

  async getMyApplications(): Promise<LeaveApplication[]> {
    const res = await apiClient.get<LeaveApplication[]>('/leave-applications/my-applications');
    return res.data;
  },

  async getApplicationById(id: string): Promise<LeaveApplication> {
    const res = await apiClient.get<LeaveApplication>(`/leave-applications/${id}`);
    return res.data;
  },

  async uploadDocument(applicationId: string, file: File): Promise<{ message: string; filename: string }> {
    const formData = new FormData();
    formData.append('file', file);
    const res = await apiClient.post(`/leave-applications/${applicationId}/upload-document`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  async cancelApplication(applicationId: string): Promise<{ message: string }> {
    const res = await apiClient.post(`/leave-applications/${applicationId}/cancel`);
    return res.data;
  },

  async withdrawApplication(applicationId: string): Promise<{ message: string }> {
    const res = await apiClient.post(`/leave-applications/${applicationId}/withdraw`);
    return res.data;
  },

  async getPendingApprovals(): Promise<LeaveApplication[]> {
    const res = await apiClient.get<LeaveApplication[]>('/approvals/pending');
    return res.data;
  },

  async takeApprovalAction(
    applicationId: string,
    status: 'APPROVED' | 'REJECTED',
    comments?: string,
    overrideCapacity?: boolean,
    overrideJustification?: string
  ): Promise<LeaveApplication> {
    const res = await apiClient.post<LeaveApplication>(`/approvals/${applicationId}/action`, {
      status,
      comments: comments || null,
      override_capacity: overrideCapacity || false,
      override_justification: overrideJustification || null,
    });
    return res.data;
  },

  async checkApplicationCapacity(startDate: string, endDate: string): Promise<CapacityCheckResult> {
    const res = await apiClient.post<CapacityCheckResult>('/leave-applications/check-capacity', {
      start_date: startDate,
      end_date: endDate,
    });
    return res.data;
  },

  async reassignEmployeeTeam(teamId: string, employeeId: string): Promise<{ message: string }> {
    const res = await apiClient.post<{ message: string }>(`/teams/${teamId}/reassign-employee/${employeeId}`);
    return res.data;
  },

  async getApprovalHistory(applicationId: string) {
    const res = await apiClient.get(`/approvals/${applicationId}/history`);
    return res.data;
  },

  async getTeamCalendar(startDate: string, endDate: string) {
    const res = await apiClient.get('/calendar/team-view', {
      params: { start_date: startDate, end_date: endDate },
    });
    return res.data;
  },

  async getPublicHolidays(year?: number): Promise<PublicHoliday[]> {
    const res = await apiClient.get<PublicHoliday[]>('/calendar/public-holidays', {
      params: year ? { year } : undefined,
    });
    return res.data;
  },

  async triggerHolidaySync(country = 'NG'): Promise<{ status: string; statutory_added: number; external_api_synced: number; total_holidays: number; errors: string[] }> {
    const res = await apiClient.post('/calendar/public-holidays/sync', null, {
      params: { country },
    });
    return res.data;
  },

  async getHolidaySyncStatus(): Promise<HolidaySyncStatus> {
    const res = await apiClient.get<HolidaySyncStatus>('/calendar/public-holidays/sync-status');
    return res.data;
  },

  async announceGovernmentHoliday(data: {
    name: string;
    holiday_date: string;
    announcement_url?: string;
    source_details?: string;
    jurisdiction?: string;
    is_verified?: boolean;
    auto_publish?: boolean;
  }): Promise<{ holiday: PublicHoliday; affected_applications: any[] }> {
    const res = await apiClient.post('/calendar/public-holidays/announce-government-holiday', data);
    return res.data;
  },

  async createPublicHoliday(data: { name: string; holiday_date: string; is_recurring?: boolean }): Promise<PublicHoliday> {
    const res = await apiClient.post<PublicHoliday>('/calendar/public-holidays', data);
    return res.data;
  },

  async getUtilizationReports(): Promise<LeaveUtilizationReport[]> {
    const res = await apiClient.get<LeaveUtilizationReport[]>('/reports/utilization');
    return res.data;
  },

  async getAuditLogs(limit = 50): Promise<AuditLog[]> {
    const res = await apiClient.get<AuditLog[]>('/reports/audit-logs', { params: { limit } });
    return res.data;
  },

  async getEmployees(): Promise<Employee[]> {
    const res = await apiClient.get<Employee[]>('/employees');
    return res.data;
  },

  async createEmployee(data: any): Promise<Employee> {
    const res = await apiClient.post<Employee>('/employees', data);
    return res.data;
  },

  async updateEmployee(employeeId: string, data: any): Promise<Employee> {
    const res = await apiClient.patch<Employee>(`/employees/${employeeId}`, data);
    return res.data;
  },

  async getApplicationDocuments(applicationId: string): Promise<ApplicationDocument[]> {
    const res = await apiClient.get<ApplicationDocument[]>(`/leave-applications/${applicationId}/documents`);
    return res.data;
  },

  async downloadDocument(documentId: string, originalName: string): Promise<void> {
    const res = await apiClient.get(`/leave-applications/documents/${documentId}/download`, {
      responseType: 'blob',
    });
    const url = window.URL.createObjectURL(new Blob([res.data]));
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', originalName);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  async toggleEmployeeStatus(employeeId: string): Promise<{ message: string }> {
    const res = await apiClient.patch(`/employees/${employeeId}/toggle-status`);
    return res.data;
  },

  async deleteEmployee(employeeId: string, force = false): Promise<{ message: string }> {
    const res = await apiClient.delete<{ message: string }>(`/employees/${employeeId}`, {
      params: force ? { force: true } : undefined,
    });
    return res.data;
  },

  async getTeams(): Promise<Team[]> {
    const res = await apiClient.get<Team[]>('/teams');
    return res.data;
  },

  async getTeam(teamId: string): Promise<Team> {
    const res = await apiClient.get<Team>(`/teams/${teamId}`);
    return res.data;
  },

  async updateTeamCapacity(
    teamId: string,
    data: {
      max_concurrent_leave?: number;
      min_active_staff?: number;
      is_capacity_active?: boolean;
      capacity_effective_date?: string | null;
    }
  ): Promise<Team> {
    const res = await apiClient.patch<Team>(`/teams/${teamId}/capacity`, data);
    return res.data;
  },

  async getTeamOperationalCoverage(): Promise<TeamCoverageSummary[]> {
    const res = await apiClient.get<TeamCoverageSummary[]>('/teams/operational-coverage');
    return res.data;
  },

  async checkLeaveCapacity(startDate: string, endDate: string, employeeId?: string): Promise<CapacityCheckResult> {
    const res = await apiClient.post<CapacityCheckResult>('/teams/check-capacity', {
      start_date: startDate,
      end_date: endDate,
      employee_id: employeeId || null,
    });
    return res.data;
  },

  async getCapacityForecast(days: number = 30): Promise<CapacityForecastReport> {
    const res = await apiClient.get<CapacityForecastReport>('/teams/forecasting', {
      params: { days },
    });
    return res.data;
  },

  async getMyNotifications(limit: number = 30): Promise<NotificationItem[]> {
    const res = await apiClient.get<NotificationItem[]>('/notifications/my-notifications', {
      params: { limit },
    });
    return res.data;
  },

  async getUnreadNotificationCount(): Promise<number> {
    const res = await apiClient.get<{ unread_count: number }>('/notifications/unread-count');
    return res.data.unread_count;
  },

  async markNotificationRead(id: string): Promise<NotificationItem> {
    const res = await apiClient.patch<NotificationItem>(`/notifications/${id}/read`);
    return res.data;
  },

  async markAllNotificationsRead(): Promise<{ message: string }> {
    const res = await apiClient.post<{ message: string }>('/notifications/read-all');
    return res.data;
  },

  async sendForecastDigest(days: number = 30): Promise<{ status: string; message?: string; total_shortages?: number; notified_admins_count?: number }> {
    const res = await apiClient.post('/notifications/send-forecast-digest', null, {
      params: { days },
    });
    return res.data;
  },
};

export const quarterlyLeaveService = {
  async getMyStatus(year?: number) {
    const res = await apiClient.get('/quarterly-leave/my-status', {
      params: year ? { year } : undefined,
    });
    return res.data;
  },

  async submitDeferral(formData: FormData) {
    const res = await apiClient.post('/quarterly-leave/deferrals', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  async downloadEvidence(deferralId: string, filename: string) {
    const res = await apiClient.get(`/quarterly-leave/deferrals/${deferralId}/evidence`, {
      responseType: 'blob',
    });
    const url = window.URL.createObjectURL(new Blob([res.data]));
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename || 'supporting-evidence');
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  async getAdminOverview(params?: {
    year?: number;
    quarter?: number;
    team_id?: string;
    status?: string;
  }) {
    const res = await apiClient.get('/quarterly-leave/admin/overview', { params });
    return res.data;
  },

  async getAdminDeferrals(params?: { status?: string; year?: number; quarter?: number }) {
    const res = await apiClient.get('/quarterly-leave/admin/deferrals', { params });
    return res.data;
  },

  async reviewDeferral(deferralId: string, action: 'APPROVE' | 'REJECT', comments?: string) {
    const res = await apiClient.post(`/quarterly-leave/admin/deferrals/${deferralId}/review`, {
      action,
      comments: comments || null,
    });
    return res.data;
  },

  async getNotificationLogs(params?: { year?: number; quarter?: number }) {
    const res = await apiClient.get('/quarterly-leave/admin/notifications', { params });
    return res.data;
  },

  async exportComplianceCsv(year?: number, quarter?: number) {
    const res = await apiClient.get('/quarterly-leave/admin/export', {
      params: { year, quarter },
      responseType: 'blob',
    });
    const url = window.URL.createObjectURL(new Blob([res.data]));
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `quarterly_compliance_${year || 'current'}_Q${quarter || 'all'}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  async runSync(year?: number, quarter?: number) {
    const res = await apiClient.post('/quarterly-leave/admin/sync', null, {
      params: { year, quarter },
    });
    return res.data;
  },

  async runReminders(daysBeforeEnd?: number) {
    const res = await apiClient.post('/quarterly-leave/admin/run-reminders', null, {
      params: daysBeforeEnd !== undefined ? { days_before_end: daysBeforeEnd } : undefined,
    });
    return res.data;
  },
};

export const coverageService = {
  async getDashboard(params?: {
    team_id?: string;
    employee_id?: string;
    status?: CoverageStatus;
    start_date?: string;
    end_date?: string;
  }): Promise<{ summary: CoverageDashboardSummary; items: LeaveCoverageItem[] }> {
    const res = await apiClient.get('/coverage/dashboard', { params });
    return res.data;
  },

  async getMyCoverage(): Promise<{
    my_leaves: LeaveCoverageItem[];
    my_relief_duties: LeaveCoverageItem[];
  }> {
    const res = await apiClient.get('/coverage/my');
    return res.data;
  },

  async assignRelief(data: {
    application_id: string;
    relief_officer_id: string;
    override_unavailability?: boolean;
    assignment_remarks?: string;
  }): Promise<LeaveCoverageItem> {
    const res = await apiClient.post('/coverage/assign', data);
    return res.data;
  },

  async respond(
    coverageId: string,
    status: CoverageStatus,
    remarks?: string
  ): Promise<LeaveCoverageItem> {
    const res = await apiClient.post(`/coverage/${coverageId}/respond`, {
      status,
      remarks: remarks || null,
    });
    return res.data;
  },

  async addChecklistItem(
    coverageId: string,
    data: { title: string; category?: string; notes?: string }
  ) {
    const res = await apiClient.post(`/coverage/${coverageId}/checklist`, data);
    return res.data;
  },

  async toggleChecklistItem(itemId: string, is_completed: boolean, notes?: string) {
    const res = await apiClient.patch(`/coverage/checklist/${itemId}`, {
      is_completed,
      notes,
    });
    return res.data;
  },
};

export const reportsService = {
  async getExecutiveIntelligence(params?: {
    team_id?: string;
    start_date?: string;
    end_date?: string;
    year?: number;
  }): Promise<ExecutiveIntelligenceResponse> {
    const res = await apiClient.get('/reports/executive-intelligence', { params });
    return res.data;
  },

  async exportReport(
    reportType:
      | 'applications'
      | 'balances'
      | 'utilization'
      | 'quarterly'
      | 'capacity'
      | 'coverage'
      | 'approvals'
      | 'audit-logs',
    format: 'csv' | 'pdf',
    params?: { team_id?: string; start_date?: string; end_date?: string; year?: number; quarter?: number }
  ): Promise<void> {
    const res = await apiClient.get(`/reports/export/${reportType}`, {
      params: { format, ...params },
      responseType: 'blob',
    });
    const url = window.URL.createObjectURL(new Blob([res.data]));
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `hbm_${reportType}_report.${format}`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },
};
