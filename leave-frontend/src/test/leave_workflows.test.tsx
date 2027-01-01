import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApplyLeaveView } from '../views/ApplyLeaveView';
import { MyLeaveView } from '../views/MyLeaveView';
import { AdminApprovalsTab } from '../components/admin/AdminApprovalsTab';
import { AdminCoverageTab } from '../components/admin/AdminCoverageTab';
import { AdminReportsTab } from '../components/admin/AdminReportsTab';

const mockUseAuth = vi.fn();
vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../components/QuarterlyComplianceSection', () => ({
  QuarterlyComplianceSection: () => <div data-testid="quarterly-section">Quarterly Compliance</div>,
}));

vi.mock('../components/MyCoverageSection', () => ({
  MyCoverageSection: () => <div data-testid="my-coverage-section">My Coverage</div>,
}));

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    leaveService: {
      ...actual.leaveService,
      getLeaveTypes: vi.fn(),
      getMyBalances: vi.fn(),
      calculateWorkingDays: vi.fn(),
      checkLeaveCapacity: vi.fn(),
      submitApplication: vi.fn(),
      getMyApplications: vi.fn(),
      getApplicationDocuments: vi.fn().mockResolvedValue([]),
      cancelApplication: vi.fn(),
      withdrawApplication: vi.fn(),
      getPendingApprovals: vi.fn(),
      getEmployees: vi.fn(),
      getTeams: vi.fn(),
      takeApprovalAction: vi.fn(),
      getUtilizationReports: vi.fn(),
    },
    quarterlyLeaveService: {
      ...actual.quarterlyLeaveService,
      getMyStatus: vi.fn().mockResolvedValue({ deferred_ledgers: [] }),
    },
    coverageService: {
      getDashboard: vi.fn(),
      assignRelief: vi.fn(),
      respond: vi.fn(),
      addChecklistItem: vi.fn(),
      toggleChecklistItem: vi.fn(),
      getMyCoverage: vi.fn(),
    },
    reportsService: {
      getExecutiveIntelligence: vi.fn(),
      exportReport: vi.fn(),
    },
  };
});

import { coverageService, leaveService, reportsService } from '../services/api';

describe('Leave, Approvals, Coverage, and Reporting Workflows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({
      role: 'ADMIN',
      user: { id: 'u-admin', email: 'admin@cxsystem.com', role: 'ADMIN', is_active: true, employee_id: 'e-adm' },
    });
  });

  it('ApplyLeaveView displays loading/categories/error states and submits leave application', async () => {
    vi.mocked(leaveService.getLeaveTypes).mockRejectedValueOnce(new Error('Network error'));
    vi.mocked(leaveService.getMyBalances).mockResolvedValueOnce([]);

    const onSuccess = vi.fn();
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ApplyLeaveView onSuccess={onSuccess} />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Unable to load leave categories/i)).toBeInTheDocument();

    vi.mocked(leaveService.getLeaveTypes).mockResolvedValueOnce([
      {
        id: 'lt-ann',
        code: 'ANNUAL',
        name: 'Annual Leave',
        is_paid: true,
        annual_days: 20,
        requires_attachment: false,
        requires_admin_final_approval: true,
        is_active: true,
      },
    ]);
    vi.mocked(leaveService.getMyBalances).mockResolvedValueOnce([
      {
        id: 'b-1',
        leave_type_code: 'ANNUAL',
        leave_type_name: 'Annual Leave',
        year: 2026,
        opening_balance: 20,
        accrued_days: 0,
        used_days: 2,
        pending_days: 0,
        carry_forward_days: 0,
        remaining_days: 18,
      },
    ]);
    vi.mocked(leaveService.calculateWorkingDays).mockResolvedValue(3);
    vi.mocked(leaveService.checkLeaveCapacity).mockResolvedValue({
      has_conflict: false,
      team_id: null,
      team_name: null,
      team_code: null,
      max_concurrent_leave: 1,
      min_active_staff: 1,
      total_members: 2,
      exceeded_dates: [],
      max_absent_on_any_day: 1,
      warning_message: null,
    });
    vi.mocked(leaveService.submitApplication).mockResolvedValueOnce({
      id: 'app-1',
      application_number: 'LV-2026-0001',
      employee_id: 'emp-1',
      leave_type_id: 'lt-ann',
      start_date: '2026-11-16',
      end_date: '2026-11-18',
      total_days: 3,
      reason: 'Family vacation',
      status: 'SUBMITTED',
      rejection_reason: null,
      created_at: '2026-11-01T10:00:00Z',
      approvals: [],
    });

    await user.click(screen.getByRole('button', { name: /Retry/i }));
    expect(await screen.findByText('Annual Leave')).toBeInTheDocument();
    expect(screen.getByText('18 days available')).toBeInTheDocument();

    const dateInputs = document.querySelectorAll('input[type="date"]');
    await user.type(dateInputs[0] as HTMLElement, '2026-11-16');
    await user.type(dateInputs[1] as HTMLElement, '2026-11-18');
    await user.type(screen.getByRole('textbox'), 'Family vacation');
    await user.click(screen.getByRole('button', { name: /Submit Application/i }));

    await waitFor(() => expect(leaveService.submitApplication).toHaveBeenCalledTimes(1));
  });

  it('MyLeaveView displays balances, empty applications state, and approved final decision badge', async () => {
    vi.mocked(leaveService.getMyApplications).mockResolvedValueOnce([
      {
        id: 'app-approved',
        application_number: 'LV-2026-7777',
        employee_id: 'e1',
        leave_type_id: 'lt-ann',
        start_date: '2026-08-03',
        end_date: '2026-08-05',
        total_days: 3,
        reason: 'Rest break',
        status: 'ADMIN_APPROVED',
        rejection_reason: null,
        created_at: '2026-07-20T09:00:00Z',
        approvals: [],
      },
    ]);
    vi.mocked(leaveService.getLeaveTypes).mockResolvedValueOnce([
      {
        id: 'lt-ann',
        code: 'ANNUAL',
        name: 'Annual Leave',
        is_paid: true,
        annual_days: 20,
        requires_attachment: false,
        requires_admin_final_approval: true,
        is_active: true,
      },
    ]);
    vi.mocked(leaveService.getMyBalances).mockResolvedValueOnce([
      {
        id: 'bal-1',
        leave_type_code: 'ANNUAL',
        leave_type_name: 'Annual Leave',
        year: 2026,
        opening_balance: 20,
        accrued_days: 0,
        used_days: 3,
        pending_days: 0,
        carry_forward_days: 0,
        remaining_days: 17,
      },
    ]);

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <MyLeaveView initialTab="applications" />
      </MemoryRouter>
    );

    expect(await screen.findByText('LV-2026-7777')).toBeInTheDocument();
    expect(screen.getAllByText('Approved').length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole('button', { name: /Leave Balances/i }));
    expect(await screen.findByText('Annual Leave')).toBeInTheDocument();
    expect(screen.getByText('17')).toBeInTheDocument();
  });

  it('Supervisor/Admin approvals tab approves and rejects applications accurately', async () => {
    vi.mocked(leaveService.getPendingApprovals).mockResolvedValue([
      {
        id: 'app-pend',
        application_number: 'LV-2026-9001',
        employee_id: 'emp-1',
        leave_type_id: 'lt-ann',
        start_date: '2026-10-12',
        end_date: '2026-10-14',
        total_days: 3,
        reason: 'Annual rest',
        status: 'SUBMITTED',
        rejection_reason: null,
        created_at: '2026-10-01T08:00:00Z',
        approvals: [],
      },
    ]);
    vi.mocked(leaveService.getEmployees).mockResolvedValue([
      {
        id: 'emp-1',
        user_id: 'u-1',
        employee_code: 'EMP-101',
        first_name: 'Grace',
        last_name: 'Okafor',
        hire_date: '2024-01-01',
        team_id: 't1',
        supervisor_id: null,
      },
    ]);
    vi.mocked(leaveService.takeApprovalAction).mockResolvedValue({} as any);

    const onStatusMsg = vi.fn();
    const user = userEvent.setup();
    render(<AdminApprovalsTab refreshTrigger={0} onStatusMsg={onStatusMsg} />);

    expect(await screen.findByText(/Grace Okafor \(EMP-101\)/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Authorize/i }));
    await user.click(screen.getByRole('button', { name: /Confirm Authorization/i }));

    await waitFor(() =>
      expect(leaveService.takeApprovalAction).toHaveBeenCalledWith('app-pend', 'APPROVED', '', false, undefined)
    );

    await user.click(screen.getByRole('button', { name: /Decline/i }));
    const textarea = screen.getByPlaceholderText(/Explain why this leave application is declined/i);
    await user.type(textarea, 'Insufficient shift coverage');
    await user.click(screen.getByRole('button', { name: /Confirm Decline/i }));

    await waitFor(() =>
      expect(leaveService.takeApprovalAction).toHaveBeenCalledWith(
        'app-pend',
        'REJECTED',
        'Insufficient shift coverage',
        false,
        undefined
      )
    );
  });

  it('AdminCoverageTab displays coverage dashboard and assigns a relief officer', async () => {
    vi.mocked(coverageService.getDashboard).mockResolvedValue({
      summary: {
        currently_on_leave: 1,
        upcoming_scheduled: 2,
        uncovered_count: 1,
        pending_assignments: 0,
        accepted_assignments: 1,
        declined_assignments: 0,
        outstanding_handovers: 1,
        gaps_by_team: [{ team_name: 'Inbound CX', gap_count: 1 }],
      },
      items: [
        {
          id: 'cov-1',
          application_id: 'app-1',
          application_number: 'LV-2026-5050',
          leave_type_name: 'Annual Leave',
          leave_status: 'ADMIN_APPROVED',
          employee_id: 'emp-1',
          employee_name: 'Tunde Adeyemi',
          employee_code: 'EMP-201',
          team_id: 'team-1',
          team_name: 'Inbound CX',
          supervisor_id: 'sup-1',
          supervisor_name: 'Lead Sup',
          relief_officer_id: null,
          relief_officer_name: null,
          relief_officer_code: null,
          start_date: '2026-10-20',
          end_date: '2026-10-22',
          status: 'PENDING_ASSIGNMENT',
          assignment_remarks: null,
          response_remarks: null,
          override_unavailability: false,
          assigned_at: null,
          responded_at: null,
          checklist_completed: 2,
          checklist_total: 8,
          checklist: [],
        },
      ],
    });
    vi.mocked(leaveService.getTeams).mockResolvedValue([
      {
        id: 'team-1',
        name: 'Inbound CX',
        code: 'INB',
        max_concurrent_leave: 2,
        min_active_staff: 2,
        is_capacity_active: true,
        member_count: 4,
        members: [],
      },
    ]);
    vi.mocked(leaveService.getEmployees).mockResolvedValue([
      {
        id: 'emp-2',
        user_id: 'u-2',
        employee_code: 'EMP-202',
        first_name: 'Chidi',
        last_name: 'Nwosu',
        hire_date: '2024-01-01',
        team_id: 'team-1',
        supervisor_id: null,
        is_active: true,
      },
    ]);
    vi.mocked(coverageService.assignRelief).mockResolvedValueOnce({} as any);

    const onStatusMsg = vi.fn();
    const user = userEvent.setup();
    render(<AdminCoverageTab refreshTrigger={0} onStatusMsg={onStatusMsg} />);

    expect(await screen.findByText(/Tunde Adeyemi/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Assign Relief/i }));

    const selectEl = screen.getByDisplayValue('Choose eligible employee...');
    await user.selectOptions(selectEl, 'emp-2');
    await user.click(screen.getByRole('button', { name: /Confirm Assignment/i }));

    await waitFor(() =>
      expect(coverageService.assignRelief).toHaveBeenCalledWith(
        expect.objectContaining({
          application_id: 'app-1',
          relief_officer_id: 'emp-2',
        })
      )
    );
  });

  it('AdminReportsTab renders executive KPIs and exports CSV & PDF reports', async () => {
    vi.mocked(leaveService.getUtilizationReports).mockResolvedValueOnce([
      { employee_code: 'EMP-201', employee_name: 'Tunde Adeyemi', approved_days_taken: 5 },
    ]);
    vi.mocked(leaveService.getTeams).mockResolvedValueOnce([]);
    vi.mocked(reportsService.getExecutiveIntelligence).mockResolvedValueOnce({
      kpis: {
        total_employees: 10,
        employees_on_leave_today: 2,
        employees_available_today: 8,
        pending_applications: 1,
        approved_upcoming_leave: 3,
        rejected_applications: 0,
        avg_turnaround_calendar_hours: 14.5,
        avg_turnaround_working_hours: 6.2,
        turnaround_sample_size: 4,
        turnaround_method: 'Calendar & working hours',
        leave_utilization_rate_pct: 22.5,
        quarterly_compliance_rate_pct: 90.0,
        team_capacity_utilization_pct: 40.0,
        uncovered_leave_assignments: 1,
      },
      absence_breakdown: {
        planned_days: 15,
        unplanned_days: 3,
        sick_days: 2,
        emergency_days: 1,
        other_days: 0,
        by_leave_type: [
          { leave_type_code: 'ANNUAL', leave_type_name: 'Annual Leave', classification: 'PLANNED', count: 3, days: 15 },
        ],
      },
      quarterly_compliance: {
        year: 2026,
        quarter: 4,
        compliant: 9,
        non_compliant: 0,
        approaching_deadline: 1,
        compliance_rate_pct: 90.0,
        by_team: [],
        historical_trends: [
          { quarter: 'Q1', total: 10, compliant: 10, compliance_rate_pct: 100 },
          { quarter: 'Q2', total: 10, compliant: 9, compliance_rate_pct: 90 },
          { quarter: 'Q3', total: 10, compliant: 9, compliance_rate_pct: 90 },
          { quarter: 'Q4', total: 10, compliant: 9, compliance_rate_pct: 90 },
        ],
      },
    });
    vi.mocked(reportsService.exportReport).mockResolvedValue(undefined);

    const user = userEvent.setup();
    render(<AdminReportsTab refreshTrigger={0} />);

    expect(await screen.findByText('14.5h')).toBeInTheDocument();
    expect(screen.getAllByText('90%').length).toBeGreaterThanOrEqual(1);

    const csvButtons = screen.getAllByRole('button', { name: 'CSV' });
    const pdfButtons = screen.getAllByRole('button', { name: 'PDF' });
    await user.click(csvButtons[0]);
    await user.click(pdfButtons[0]);

    await waitFor(() => {
      expect(reportsService.exportReport).toHaveBeenCalledWith('applications', 'csv', expect.any(Object));
      expect(reportsService.exportReport).toHaveBeenCalledWith('applications', 'pdf', expect.any(Object));
    });
  });
});
