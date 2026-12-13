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
});
