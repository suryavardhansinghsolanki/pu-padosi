import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { LoanDetailPage } from './LoanDetailPage';

const checkInSpy = vi.fn().mockResolvedValue({});
const noShowSpy = vi.fn().mockResolvedValue({});
const respondAttestedSpy = vi.fn().mockResolvedValue({});

let currentScenario: 'checkin_noshow' | 'attested_pending' = 'checkin_noshow';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'borrower-1', email: '2025btech@poornima.edu.in' },
    profile: { id: 'borrower-1', role: 'student', display_name: 'Borrower One' },
    karmaBalance: 50,
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/notifications', () => ({
  syncLoanReminders: vi.fn().mockResolvedValue(0),
  fetchMyNotifications: vi.fn().mockResolvedValue([]),
  subscribeToNotificationsRealtime: vi.fn().mockReturnValue(() => {}),
}));

vi.mock('../lib/campusConfig', () => ({
  fetchCampusConfig: vi.fn().mockResolvedValue({
    zones: [],
    departments: [],
    meetupPoints: [{ id: 'mp-1', name: 'Central Library' }],
  }),
}));

vi.mock('../lib/accountability', () => ({
  fetchLoanEvents: vi.fn().mockResolvedValue([
    {
      id: 'ev-1',
      loan_id: 'loan-1',
      actor_id: 'borrower-1',
      actor_role: 'borrower',
      event_type: 'loan_created_accepted',
      from_status: null,
      to_status: 'accepted',
      metadata: {},
      created_at: '2026-12-12T08:00:00Z',
    },
  ]),
  fetchPolicyConfig: vi.fn().mockResolvedValue([
    {
      key: 'pickup_checkin_grace_minutes',
      value_json: 30,
      value_type: 'integer',
      description: 'Wait minutes',
      min_int: 5,
      max_int: 240,
      updated_by: null,
      updated_at: '2026-12-12T00:00:00Z',
    },
  ]),
}));

vi.mock('../lib/loans', async () => {
  const actual = await vi.importActual<typeof import('../lib/loans')>('../lib/loans');
  return {
    ...actual,
    checkInAtMeetup: (...args: unknown[]) => checkInSpy(...args),
    reportHandoverNoShow: (...args: unknown[]) => noShowSpy(...args),
    respondAttestedPickup: (...args: unknown[]) => respondAttestedSpy(...args),
    fetchLoanCheckins: vi.fn().mockImplementation(() =>
      Promise.resolve(
        currentScenario === 'checkin_noshow'
          ? [
              {
                id: 'chk-1',
                loan_id: 'loan-1',
                phase: 'pickup',
                user_id: 'borrower-1',
                meetup_point_id: 'mp-1',
                // Checked in 45 minutes ago so grace window has elapsed
                checked_in_at: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
              },
            ]
          : [],
      ),
    ),
    fetchHandoversForLoan: vi.fn().mockImplementation(() =>
      Promise.resolve(
        currentScenario === 'attested_pending'
          ? [
              {
                id: 'ho-1',
                loan_id: 'loan-1',
                phase: 'pickup',
                method: 'lender_attested',
                lender_photo_path: 'loan-1/pickup-lender-1.jpg',
                lender_photo_at: '2026-12-12T09:00:00Z',
                borrower_photo_path: null,
                borrower_photo_at: null,
                confirm_deadline: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
                confirmed_at: null,
                confirmed_by: null,
              },
            ]
          : [],
      ),
    ),
    fetchLoanById: vi.fn().mockImplementation(() =>
      Promise.resolve({
        id: 'loan-1',
        listing_id: 'list-1',
        request_id: null,
        lender_id: 'lender-1',
        borrower_id: 'borrower-1',
        item_title: 'Drawing Kit',
        estimated_value_inr: 600,
        accessories_snapshot: ['Compass'],
        meetup_point_id: 'mp-1',
        borrower_note: '',
        status: currentScenario === 'attested_pending' ? 'handed_over' : 'accepted',
        due_at: '2026-12-20T10:00:00Z',
        accepted_at: '2026-12-12T08:00:00Z',
        handed_over_at: null,
        returned_at: null,
        dispute_reason: null,
        created_at: '2026-12-12T08:00:00Z',
        updated_at: '2026-12-12T08:00:00Z',
        lender: { id: 'lender-1', display_name: 'Lender One' },
        borrower: { id: 'borrower-1', display_name: 'Borrower One' },
      }),
    ),
  };
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/loans/loan-1']}>
      <Routes>
        <Route path="/loans/:id" element={<LoanDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('LoanDetailPage Phase 2 reliability UI', () => {
  it('shows Report Peer No-Show after grace period and renders loan_events timeline', async () => {
    currentScenario = 'checkin_noshow';
    renderPage();

    const noShowBtn = await screen.findByRole('button', { name: /Report Peer No-Show/i });
    expect(screen.getByText(/Verified Loan Timeline \(1\)/i)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(noShowBtn);
    await waitFor(() => {
      expect(noShowSpy).toHaveBeenCalledWith('loan-1', 'pickup');
    });
  });

  it('lets borrower confirm or dispute a lender_attested pickup with accessory checklist', async () => {
    currentScenario = 'attested_pending';
    renderPage();

    expect(
      await screen.findByText(/Lender-Attested Pickup — Awaiting Confirmation/i),
    ).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /Confirm I Received Item/i });
    expect(confirmBtn).toBeDisabled();

    const user = userEvent.setup();
    // Scope to the amber attested-pickup confirmation box to avoid duplicate Compass checkbox inside return QrHandoverPanel
    const compassCheckbox = screen.getAllByLabelText('Compass')[0];
    if (!compassCheckbox) throw new Error('Expected Compass checkbox');
    await user.click(compassCheckbox);
    expect(confirmBtn).toBeEnabled();

    await user.click(confirmBtn);
    await waitFor(() => {
      expect(respondAttestedSpy).toHaveBeenCalledWith('loan-1', 'confirm', {
        disputeCategory: 'not_received',
        reason: '',
        checklist: ['Compass'],
      });
    });
  });
});
