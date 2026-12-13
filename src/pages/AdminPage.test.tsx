import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AdminPage } from './AdminPage';

const updatePolicySpy = vi.fn().mockResolvedValue({
  key: 'max_active_borrows',
  value_json: 3,
  value_type: 'integer',
  description: 'Maximum concurrent active borrows allowed per student',
  min_int: 1,
  max_int: 20,
  updated_by: 'admin-1',
  updated_at: '2026-12-12T00:00:00Z',
});
const decideDisputeSpy = vi.fn().mockResolvedValue({});
const decideAppealSpy = vi.fn().mockResolvedValue({});
const inspectChatSpy = vi.fn().mockResolvedValue([
  {
    id: 'msg-d1',
    loan_id: 'loan-disp-1',
    sender_id: 'borrower-1',
    body_masked: 'Meeting near Library [phone hidden]',
    created_at: '2026-12-12T09:00:00Z',
  },
]);

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', email: 'admin.test@poornima.edu.in' },
    profile: {
      id: 'admin-1',
      email: 'admin.test@poornima.edu.in',
      display_name: 'Test Admin',
      role: 'admin',
    },
    karmaBalance: 50,
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/notifications', () => ({
  syncLoanReminders: vi.fn().mockResolvedValue(0),
  fetchMyNotifications: vi.fn().mockResolvedValue([]),
  subscribeToNotificationsRealtime: vi.fn().mockReturnValue(() => {}),
}));

vi.mock('../lib/accountability', async () => {
  const actual = await vi.importActual<typeof import('../lib/accountability')>('../lib/accountability');
  return {
    ...actual,
    adminUpdatePolicyConfig: (...args: unknown[]) => updatePolicySpy(...args),
  };
});

vi.mock('../lib/admin', () => ({
  fetchAdminSnapshot: vi.fn().mockResolvedValue({
    users: [],
    reports: [],
    disputedLoans: [],
    loanDisputes: [],
    disputeLoansById: {},
    disputeStatsByUser: {},
    overdueFlaggedLoans: [],
    disputePickupHandovers: {},
    listings: [],
    zones: [],
    departments: [],
    meetupPoints: [],
    policyConfig: [
      {
        key: 'max_active_borrows',
        value_json: 2,
        value_type: 'integer',
        description: 'Maximum concurrent active borrows allowed per student',
        min_int: 1,
        max_int: 20,
        updated_by: null,
        updated_at: '2026-12-12T00:00:00Z',
      },
    ],
    auditLogs: [
      {
        id: 'a1',
        admin_id: 'admin-1',
        action: 'view_user_directory',
        target_type: 'profiles',
        target_id: null,
        details: { limit: 200 },
        created_at: '2026-12-12T00:00:00Z',
      },
    ],
  }),
  adminResolveReport: vi.fn(),
  adminResolveDispute: vi.fn(),
  adminDecideDispute: (...args: unknown[]) => decideDisputeSpy(...args),
  adminDecideAppeal: (...args: unknown[]) => decideAppealSpy(...args),
  adminGetDisputeChat: (...args: unknown[]) => inspectChatSpy(...args),
  adminSetListingHidden: vi.fn(),
  adminSetUserSuspended: vi.fn(),
  adminAddZone: vi.fn(),
  adminAddDepartment: vi.fn(),
  adminAddMeetupPoint: vi.fn(),
  adminToggleConfigActive: vi.fn(),
}));

describe('AdminPage Phase 1 Accountability Config', () => {
  it('displays policy_config controls and audit logs on the Config tab and saves updates via RPC', async () => {
    render(
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>,
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Campus Config/i }));

    expect(await screen.findByText(/Accountability Policy Config \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Append-Only Admin Audit Log \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/view_user_directory/i)).toBeInTheDocument();

    const reasonInput = screen.getByPlaceholderText(/Reason for config change/i);
    fireEvent.change(reasonInput, { target: { value: 'Semester test window adjustment' } });

    const policyInput = screen.getByLabelText(/Policy value for max_active_borrows/i);
    fireEvent.change(policyInput, { target: { value: '3' } });

    await user.click(screen.getByRole('button', { name: /^Save$/i }));
    await waitFor(() => {
      expect(updatePolicySpy).toHaveBeenCalledWith(
        'max_active_borrows',
        3,
        'Semester test window adjustment',
      );
    });
  });

  it('displays 7d+ auto-flagged overdue loans in the Reports queue', async () => {
    const adminModule = await import('../lib/admin');
    vi.mocked(adminModule.fetchAdminSnapshot).mockResolvedValueOnce({
      users: [],
      reports: [],
      disputedLoans: [],
      loanDisputes: [],
      disputeLoansById: {},
      disputeStatsByUser: {},
      overdueFlaggedLoans: [
        {
          id: 'loan-over-7',
          listing_id: 'list-9',
          request_id: null,
          lender_id: 'lender-1',
          borrower_id: 'borrower-9',
          item_title: 'TI-84 Graphing Calculator',
          estimated_value_inr: 1200,
          meetup_point_id: null,
          borrower_note: '',
          status: 'overdue',
          due_at: new Date(Date.now() - 8 * 86_400_000).toISOString(),
          accepted_at: '2026-12-01T10:00:00Z',
          handed_over_at: '2026-12-01T11:00:00Z',
          returned_at: null,
          dispute_reason: null,
          admin_flagged_overdue_at: new Date(Date.now() - 86_400_000).toISOString(),
          created_at: '2026-12-01T09:00:00Z',
          updated_at: '2026-12-10T09:00:00Z',
        },
      ],
      disputePickupHandovers: {},
      listings: [],
      zones: [],
      departments: [],
      meetupPoints: [],
      policyConfig: [],
      auditLogs: [],
    });

    render(
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>,
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Reports \(1\)/i }));
    expect(
      await screen.findByText(/Long-Overdue Loans — 7d\+ Auto-Flagged \(1\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText('TI-84 Graphing Calculator')).toBeInTheDocument();
    expect(screen.getByText(/8d overdue/i)).toBeInTheDocument();
  });

  it('enforces fixed outcomes, audited chat access, and different-admin appeal block', async () => {
    const adminModule = await import('../lib/admin');
    vi.mocked(adminModule.fetchAdminSnapshot).mockResolvedValue({
      users: [],
      reports: [],
      disputedLoans: [],
      loanDisputes: [
        {
          id: 'disp-open-1',
          loan_id: 'loan-disp-1',
          opened_by: 'lender-1',
          against_user_id: 'borrower-1',
          category: 'damage',
          description: 'Screen cracked upon return',
          opener_photo_paths: [],
          response_deadline: new Date(Date.now() + 24 * 3_600_000).toISOString(),
          responded_by: 'borrower-1',
          response_text: 'Crack existed at pickup',
          respondent_photo_paths: [],
          responded_at: '2026-12-12T10:00:00Z',
          sla_deadline: new Date(Date.now() + 18 * 3_600_000).toISOString(),
          status: 'awaiting_admin',
          outcome: null,
          fault_party: null,
          suspension_days: null,
          is_frivolous: false,
          decision_reason: null,
          decided_by: null,
          decided_at: null,
          appeal_count: 0,
          appealed_by: null,
          appeal_reason: null,
          appealed_at: null,
          appeal_outcome: null,
          appeal_fault_party: null,
          appeal_suspension_days: null,
          appeal_is_frivolous: false,
          appeal_decision_reason: null,
          appeal_decided_by: null,
          appeal_decided_at: null,
          evidence_purge_after: null,
          evidence_purged_at: null,
          created_at: '2026-12-12T08:00:00Z',
          updated_at: '2026-12-12T10:00:00Z',
        },
        {
          id: 'disp-appeal-same-admin',
          loan_id: 'loan-disp-2',
          opened_by: 'lender-2',
          against_user_id: 'borrower-2',
          category: 'loss',
          description: 'Lost lab goggles',
          opener_photo_paths: [],
          response_deadline: '2026-12-10T10:00:00Z',
          responded_by: null,
          response_text: null,
          respondent_photo_paths: [],
          responded_at: null,
          sla_deadline: new Date(Date.now() + 12 * 3_600_000).toISOString(),
          status: 'appealed',
          outcome: 'karma_penalty',
          fault_party: 'borrower',
          suspension_days: null,
          is_frivolous: false,
          decision_reason: 'Item was not returned',
          decided_by: 'admin-1',
          decided_at: '2026-12-11T10:00:00Z',
          appeal_count: 1,
          appealed_by: 'borrower-2',
          appeal_reason: 'Left it at hostel reception',
          appealed_at: '2026-12-12T10:00:00Z',
          appeal_outcome: null,
          appeal_fault_party: null,
          appeal_suspension_days: null,
          appeal_is_frivolous: false,
          appeal_decision_reason: null,
          appeal_decided_by: null,
          appeal_decided_at: null,
          evidence_purge_after: null,
          evidence_purged_at: null,
          created_at: '2026-12-10T08:00:00Z',
          updated_at: '2026-12-12T10:00:00Z',
        },
      ],
      disputeLoansById: {
        'loan-disp-1': {
          id: 'loan-disp-1',
          listing_id: 'l1',
          request_id: null,
          lender_id: 'lender-1',
          borrower_id: 'borrower-1',
          item_title: 'Casio Scientific Calculator',
          estimated_value_inr: 900,
          meetup_point_id: null,
          borrower_note: '',
          status: 'disputed',
          due_at: '2026-12-12T18:00:00Z',
          accepted_at: null,
          handed_over_at: null,
          returned_at: null,
          dispute_reason: 'damage',
          created_at: '2026-12-12T07:00:00Z',
          updated_at: '2026-12-12T08:00:00Z',
        },
      },
      disputeStatsByUser: {
        'lender-1': {
          user_id: 'lender-1',
          total_loans: 5,
          disputes_opened: 1,
          disputes_against: 0,
          frivolous_count: 0,
          fault_count: 0,
          dispute_rate_pct: 20,
        },
      },
      overdueFlaggedLoans: [],
      disputePickupHandovers: {},
      listings: [],
      zones: [],
      departments: [],
      meetupPoints: [],
      policyConfig: [],
      auditLogs: [],
    });

    render(
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>,
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Reports \(2\)/i }));

    expect(await screen.findByText(/SLA: 18h remaining/i)).toBeInTheDocument();
    expect(screen.getByText(/Reference Value \(Not Compensation\): ₹900/i)).toBeInTheDocument();
    expect(screen.getByText(/1 opened • 0 frivolous \(20% rate\)/i)).toBeInTheDocument();
    expect(
      screen.getByText(/You decided the initial ruling — a different admin must review this appeal/i),
    ).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: /Inspect Audited Dispute Chat/i })[0]!);
    expect(inspectChatSpy).toHaveBeenCalledWith('loan-disp-1');
    expect(await screen.findByText(/Meeting near Library \[phone hidden\]/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Fixed Outcome/i), {
      target: { value: 'temp_suspension' },
    });
    await user.type(
      screen.getByPlaceholderText(/Required written decision reason/i),
      'Confirmed crack in return photo compared to pickup.',
    );
    await user.click(screen.getByRole('button', { name: /Submit Dispute Decision/i }));

    await waitFor(() => {
      expect(decideDisputeSpy).toHaveBeenCalledWith({
        disputeId: 'disp-open-1',
        outcome: 'temp_suspension',
        faultParty: 'borrower',
        suspensionDays: 7,
        decisionReason: 'Confirmed crack in return photo compared to pickup.',
        isFrivolous: false,
        markItemLost: false,
      });
    });
  });
});
