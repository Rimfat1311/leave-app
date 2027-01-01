export type UserRole = 'CALL_CENTER' | 'SUPERVISOR' | 'ADMIN';

export type ApplicationStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'SUPERVISOR_APPROVED'
  | 'ADMIN_APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'WITHDRAWN';

export type ApprovalStage = 'SUPERVISOR' | 'ADMIN';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface User {
  id: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  must_change_password?: boolean;
  employee_id: string | null;
}

export interface Employee {
  id: string;
  user_id: string;
  employee_code: string;
  first_name: string;
  last_name: string;
  hire_date: string;
  team_id: string | null;
  supervisor_id: string | null;
  email?: string | null;
  role?: UserRole | null;
  is_active?: boolean | null;
}

export interface ApplicationDocument {
  id: string;
  original_name: string;
  file_size: number;
  mime_type: string;
  uploaded_at: string;
}

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  description?: string;
  is_paid: boolean;
  annual_days: number;
  requires_attachment: boolean;
  requires_admin_final_approval: boolean;
  is_active: boolean;
}

export interface LeaveBalance {
  id: string;
  leave_type_code: string;
  leave_type_name: string;
  year: number;
  opening_balance: number;
  accrued_days: number;
  used_days: number;
  pending_days: number;
  carry_forward_days: number;
  remaining_days: number;
}

export interface ApprovalDetail {
  id: string;
  stage: ApprovalStage;
  status: ApprovalStatus;
  approver_id: string;
  comments: string | null;
  actioned_at: string | null;
}

export interface LeaveApplication {
  id: string;
  application_number: string;
  employee_id: string;
  leave_type_id: string;
  start_date: string;
  end_date: string;
  total_days: number;
  reason: string;
  status: ApplicationStatus;
  rejection_reason: string | null;
  is_capacity_override?: boolean;
  capacity_override_reason?: string | null;
  capacity_warning?: string | null;
  created_at: string;
  approvals: ApprovalDetail[];
}

export interface TeamMember {
  id: string;
  employee_code: string;
  first_name: string;
  last_name: string;
}

export interface Team {
  id: string;
  name: string;
  code: string;
  supervisor_id?: string | null;
  max_concurrent_leave: number;
  min_active_staff: number;
  is_capacity_active: boolean;
  capacity_effective_date?: string | null;
  member_count: number;
  members: TeamMember[];
}

export interface TeamCoverageSummary {
  team_id: string;
  team_name: string;
  team_code: string;
  max_concurrent_leave: number;
  min_active_staff: number;
  is_capacity_active: boolean;
  capacity_effective_date?: string | null;
  total_members: number;
  on_leave_today: number;
  available_today: number;
  utilization_pct: number;
  has_shortage_today: boolean;
}

export interface CapacityCheckResult {
  has_conflict: boolean;
  team_id: string | null;
  team_name: string | null;
  team_code: string | null;
  max_concurrent_leave: number;
  min_active_staff: number;
  total_members: number;
  exceeded_dates: string[];
  max_absent_on_any_day: number;
  warning_message: string | null;
}

export interface DailyBreachForecast {
  date: string;
  day_name: string;
  total_members: number;
  absent_count: number;
  projected_active_staff: number;
  max_concurrent_leave: number;
  min_active_staff: number;
  concurrent_breach: boolean;
  duty_breach: boolean;
  absent_employees: Array<{
    employee_id: string;
    employee_name: string;
    status: string;
    application_number: string;
  }>;
}

export interface TeamCapacityForecast {
  team_id: string;
  team_name: string;
  team_code: string;
  total_members: number;
  max_concurrent_leave: number;
  min_active_staff: number;
  is_capacity_active: boolean;
  capacity_effective_date?: string | null;
  total_breach_days: number;
  max_absent_in_horizon: number;
  daily_breaches: DailyBreachForecast[];
}

export interface CapacityForecastReport {
  horizon_days: number;
  start_date: string;
  end_date: string;
  total_working_days: number;
  total_shortages_count: number;
  has_shortages: boolean;
  teams: TeamCapacityForecast[];
}

export interface PublicHoliday {
  id: string;
  name: string;
  holiday_date: string;
  is_recurring: boolean;
  is_published?: boolean;
  confirmation_status?: 'PREDICTED' | 'OFFICIALLY_CONFIRMED' | 'PENDING_VERIFICATION';
  source_type?: 'GOVERNMENT_ANNOUNCEMENT' | 'EXTERNAL_API' | 'STATUTORY_LIBRARY' | 'MANUAL_ADMIN';
  country_code?: string;
  jurisdiction?: string;
  source_details?: string | null;
  official_announcement_url?: string | null;
  detected_at?: string | null;
  last_synced_at?: string | null;
}

export interface HolidaySyncStatus {
  engine_status: string;
  last_sync_time: string | null;
  last_sync_status: string;
  rolling_years_covered: string;
  total_holidays_count: number;
  statutory_count: number;
  external_api_count: number;
  government_announcements_count: number;
  sync_errors: string[];
}

export interface LeaveUtilizationReport {
  employee_code: string;
  employee_name: string;
  approved_days_taken: number;
}

export interface AuditLog {
  id: string;
  user_id: string | null;
  actor_name?: string;
  action: string;
  action_label?: string;
  entity_name: string;
  entity_type_label?: string;
  entity_id: string;
  entity_label?: string;
  summary?: string;
  details: Record<string, any> | null;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  notification_type: string;
  link_url?: string | null;
  is_read: boolean;
  email_sent: boolean;
  email_recipient?: string | null;
  created_at: string;
}

export type QuarterlyComplianceStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'EXCEPTION_REQUESTED'
  | 'EXCEPTION_PENDING'
  | 'EXCEPTION_APPROVED'
  | 'EXCEPTION_REJECTED'
  | 'NON_COMPLIANT';

export type DeferralRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type DeferredLedgerStatus = 'ACTIVE' | 'EXHAUSTED' | 'EXPIRED';

export interface QuarterlyComplianceItem {
  id: string;
  employee_id: string;
  employee_name: string;
  employee_code: string;
  team_name?: string | null;
  year: number;
  quarter: number;
  required_days: number;
  taken_days: number;
  remaining_days: number;
  deferred_days: number;
  status: QuarterlyComplianceStatus;
  last_calculated_at: string;
}

export interface DeferralRequestResponse {
  id: string;
  employee_id: string;
  employee_name?: string | null;
  employee_code?: string | null;
  year: number;
  quarter: number;
  days_requested: number;
  reason: string;
  unavoidable_circumstances: string;
  proposed_start_date: string;
  proposed_end_date: string;
  declaration_accepted: boolean;
  has_evidence: boolean;
  evidence_original_name?: string | null;
  status: DeferralRequestStatus;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_comments?: string | null;
  created_at: string;
}

export interface DeferredLedgerResponse {
  id: string;
  employee_id: string;
  deferral_request_id: string;
  source_year: number;
  source_quarter: number;
  valid_year: number;
  valid_quarter: number;
  approved_days: number;
  used_days: number;
  pending_days: number;
  expired_days: number;
  remaining_days: number;
  status: DeferredLedgerStatus;
  expires_at: string;
}

export interface EmployeeQuarterlyStatusResponse {
  year: number;
  current_quarter: number;
  annual_missed_rule: string;
  compliances: QuarterlyComplianceItem[];
  deferral_requests: DeferralRequestResponse[];
  deferred_ledgers: DeferredLedgerResponse[];
}

export interface QuarterlyNotificationLogItem {
  id: string;
  employee_id: string;
  employee_name?: string | null;
  year: number;
  quarter: number;
  days_before_end: number;
  recipient_email: string;
  email_sent: boolean;
  attempts: number;
  error_summary?: string | null;
  sent_at: string;
}

export type CoverageStatus =
  | 'PENDING_ASSIGNMENT'
  | 'ASSIGNED'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'COMPLETED'
  | 'CANCELLED';

export interface HandoverChecklistItem {
  id: string;
  title: string;
  category: string;
  notes: string | null;
  is_completed: boolean;
  completed_by_name: string | null;
  completed_at: string | null;
}

export interface LeaveCoverageItem {
  id: string;
  application_id: string;
  application_number: string;
  leave_type_name: string;
  leave_status: string;
  employee_id: string;
  employee_name: string;
  employee_code: string;
  team_id: string | null;
  team_name: string;
  supervisor_id: string | null;
  supervisor_name: string;
  relief_officer_id: string | null;
  relief_officer_name: string | null;
  relief_officer_code: string | null;
  start_date: string;
  end_date: string;
  status: CoverageStatus;
  assignment_remarks: string | null;
  response_remarks: string | null;
  override_unavailability: boolean;
  assigned_at: string | null;
  responded_at: string | null;
  checklist_completed: number;
  checklist_total: number;
  checklist: HandoverChecklistItem[];
}

export interface CoverageDashboardSummary {
  currently_on_leave: number;
  upcoming_scheduled: number;
  uncovered_count: number;
  pending_assignments: number;
  accepted_assignments: number;
  declined_assignments: number;
  outstanding_handovers: number;
  gaps_by_team: { team_name: string; gap_count: number }[];
}

export interface ExecutiveIntelligenceResponse {
  kpis: {
    total_employees: number;
    employees_on_leave_today: number;
    employees_available_today: number;
    pending_applications: number;
    approved_upcoming_leave: number;
    rejected_applications: number;
    avg_turnaround_calendar_hours: number | null;
    avg_turnaround_working_hours: number | null;
    turnaround_sample_size: number;
    turnaround_method: string;
    leave_utilization_rate_pct: number;
    quarterly_compliance_rate_pct: number;
    team_capacity_utilization_pct: number;
    uncovered_leave_assignments: number;
  };
  absence_breakdown: {
    planned_days: number;
    unplanned_days: number;
    sick_days: number;
    emergency_days: number;
    other_days: number;
    by_leave_type: {
      leave_type_code: string;
      leave_type_name: string;
      classification: string;
      count: number;
      days: number;
    }[];
  };
  quarterly_compliance: {
    year: number;
    quarter: number;
    compliant: number;
    non_compliant: number;
    approaching_deadline: number;
    compliance_rate_pct: number;
    by_team: { team_name: string; total: number; compliant: number; compliance_rate_pct: number }[];
    historical_trends: { quarter: string; total: number; compliant: number; compliance_rate_pct: number }[];
  };
}
