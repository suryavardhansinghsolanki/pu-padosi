import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { LoanDetailPage } from './LoanDetailPage';

const checkInSpy = vi.fn().mockResolvedValue({});
const noShowSpy = vi.fn().mockResolvedValue({});
const respondAttestedSpy = vi.fn().mockResolvedValue({});
const sendNudgeSpy = vi.fn().mockResolvedValue({});
const requestExtensionSpy = vi.fn().mockResolvedValue({});
const respondExtensionSpy = vi.fn().mockResolvedValue({});
const openDisputeSpy = vi.fn().mockResolvedValue({});
const appealDisputeSpy = vi.fn().mockResolvedValue({});

let currentScenario:
  | 'checkin_noshow'
  | 'attested_pending'
  | 'overdue_borrower'
  | 'lender_extension_pending'
  | 'returned_within_window'
  | 'dispute_decided_appeal' = 'checkin_noshow';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: currentScenario === 'lender_extension_pending' ? 'lender-1' : 'borrower-1',
      email: '2025btech@poornima.edu.in',
    },
    profile: {
      id: currentScenario === 'lender_extension_pending' ? 'lender-1' : 'borrower-1',
      role: 'student',
      display_name: currentScenario === 'lender_extension_pending' ? 'Lender One' : 'Borrower One',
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
    {
      key: 'nudge_cooldown_hours',
      value_json: 24,
      value_type: 'integer',
      description: 'Nudge cooldown hours',
      min_int: 1,
      max_int: 72,
      updated_by: null,
      updated_at: '2026-12-12T00:00:00Z',
    },
    {
      key: 'max_extensions',
      value_json: 1,
      value_type: 'integer',
      description: 'Max extensions',
      min_int: 0,
      max_int: 5,
      updated_by: null,
      updated_at: '2026-12-12T00:00:00Z',
    },
    {
      key: 'max_extension_hours',
      value_json: 48,
      value_type: 'integer',
      description: 'Max extension hours',
      min_int: 1,
      max_int: 168,
      updated_by: null,
      updated_at: '2026-12-12T00:00:00Z',
    },
    {
      key: 'dispute_window_after_return_hours',
      value_json: 48,
      value_type: 'integer',
      description: 'Post-return dispute window',
      min_int: 1,
      max_int: 336,
      updated_by: null,
      updated_at: '2026-12-12T00:00:00Z',
    },
    {
      key: 'max_appeals_per_decision',
      value_json: 1,
      value_type: 'integer',
      description: 'Max appeals',
      min_int: 0,
      max_int: 3,
      updated_by: null,
      updated_at: '2026-12-12T00:00:00Z',
    },
  ]),
}));

vi.mock('../lib/disputes', async () => {
  const actual = await vi.importActual<typeof import('../lib/disputes')>('../lib/disputes');
  return {
    ...actual,
    openLoanDispute: (...args: unknown[]) => openDisputeSpy(...args),
    appealDisputeDecision: (...args: unknown[]) => appealDisputeSpy(...args),
    fetchDisputesForLoan: vi.fn().mockImplementation(() =>
      Promise.resolve(
        currentScenario === 'dispute_decided_appeal'
          ? [
              {
                id: 'disp-1',
                loan_id: 'loan-1',
                opened_by: 'lender-1',
                against_user_id: 'borrower-1',
                category: 'damage',
                description: 'Battery cover cracked upon return.',
                opener_photo_paths: [],
                openerPhotoUrls: [],
                response_deadline: '2026-12-12T18:00:00Z',
                responded_by: 'borrower-1',
                response_text: 'Crack was minor wear already visible.',
                respondent_photo_paths: [],
                respondentPhotoUrls: [],
                responded_at: '2026-12-12T10:00:00Z',
                sla_deadline: '2026-12-13T10:00:00Z',
                status: 'decided',
                outcome: 'karma_penalty',
                fault_party: 'borrower',
                suspension_days: null,
                is_frivolous: false,
                decision_reason: 'Damage observed on return photo.',
                decided_by: 'admin-1',
                decided_at: '2026-12-12T12:00:00Z',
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
                updated_at: '2026-12-12T12:00:00Z',
              },
            ]
          : [],
      ),
    ),
  };
});

vi.mock('../lib/loans', async () => {
  const actual = await vi.importActual<typeof import('../lib/loans')>('../lib/loans');
  return {
    ...actual,
    checkInAtMeetup: (...args: unknown[]) => checkInSpy(...args),
    reportHandoverNoShow: (...args: unknown[]) => noShowSpy(...args),
    respondAttestedPickup: (...args: unknown[]) => respondAttestedSpy(...args),
    sendLoanNudge: (...args: unknown[]) => sendNudgeSpy(...args),
    requestLoanExtension: (...args: unknown[]) => requestExtensionSpy(...args),
    respondLoanExtension: (...args: unknown[]) => respondExtensionSpy(...args),
    fetchLoanExtensions: vi.fn().mockImplementation(() =>
      Promise.resolve(
        currentScenario === 'lender_extension_pending'
          ? [
              {
                id: 'ext-1',
                loan_id: 'loan-1',
                requested_by: 'borrower-1',
                requested_hours: 24,
                previous_due_at: '2026-12-20T10:00:00Z',
                requested_due_at: '2026-12-21T10:00:00Z',
                reason: 'Need for makeup lab',
                status: 'pending',
                responded_by: null,
                responded_at: null,
                created_at: '2026-12-20T08:00:00Z',
              },
            ]
          : [],
      ),
    ),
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
        status:
          currentScenario === 'attested_pending'
            ? 'handed_over'
            : currentScenario === 'overdue_borrower' || currentScenario === 'lender_extension_pending'
              ? 'overdue'
              : currentScenario === 'returned_within_window' ||
                  currentScenario === 'dispute_decided_appeal'
                ? 'returned'
                : 'accepted',
        last_nudged_at:
          currentScenario === 'lender_extension_pending'
            ? new Date(Date.now() - 2 * 3600 * 1000).toISOString()
            : null,
        extension_count: 0,
        due_at: '2026-12-20T10:00:00Z',
        accepted_at: '2026-12-12T08:00:00Z',
        handed_over_at: null,
        returned_at:
          currentScenario === 'returned_within_window' ||
          currentScenario === 'dispute_decided_appeal'
            ? new Date(Date.now() - 6 * 3600 * 1000).toISOString()
            : null,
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

  it('shows overdue borrow lock banner and submits one-tap extension request as borrower', async () => {
    currentScenario = 'overdue_borrower';
    renderPage();

    expect(await screen.findByText(/Overdue Borrow Lock Active/i)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(
      screen.getByPlaceholderText(/Optional note for lender/i),
      'Lab deadline extended',
    );
    await user.click(screen.getByRole('button', { name: /Request \+24h Extension/i }));

    await waitFor(() => {
      expect(requestExtensionSpy).toHaveBeenCalledWith('loan-1', 24, 'Lab deadline extended');
    });
  });

  it('enforces lender nudge cooldown and lets lender approve pending extension', async () => {
    currentScenario = 'lender_extension_pending';
    renderPage();

    const nudgeBtn = await screen.findByRole('button', { name: /Send Return Nudge/i });
    expect(nudgeBtn).toBeDisabled();
    expect(screen.getByText(/Next nudge available in/i)).toBeInTheDocument();
    expect(screen.getByText(/Borrower requested \+24h return extension/i)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Approve Extension/i }));

    await waitFor(() => {
      expect(respondExtensionSpy).toHaveBeenCalledWith('ext-1', true);
    });
  });

  it('allows opening a structured dispute inside the 48h post-return window', async () => {
    currentScenario = 'returned_within_window';
    renderPage();

    const openBtn = await screen.findByRole('button', { name: /Report \/ Open Dispute/i });
    const user = userEvent.setup();
    await user.click(openBtn);

    expect(
      screen.getByText(/Reference Value \(Not Compensation, Insurance, or Recovery\)/i),
    ).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/Issue Category/i), 'missing_accessory');
    await user.type(
      screen.getByLabelText(/Describe what happened/i),
      'Compass case missing inside pouch.',
    );
    await user.click(screen.getByRole('button', { name: /Submit Dispute/i }));

    await waitFor(() => {
      expect(openDisputeSpy).toHaveBeenCalledWith(
        'loan-1',
        'missing_accessory',
        'Compass case missing inside pouch.',
        [],
      );
    });
  });

  it('renders shared evidence and lets participant submit one appeal on a decided dispute', async () => {
    currentScenario = 'dispute_decided_appeal';
    renderPage();

    expect(
      await screen.findByText(/Shared Handover Evidence Summary \(Identical for Both Parties\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Damage observed on return photo./i)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText(/Disagree\? File 1 Appeal/i),
      'Pickup photo clearly shows pre-existing wear.',
    );
    await user.click(screen.getByRole('button', { name: /Appeal Decision/i }));

    await waitFor(() => {
      expect(appealDisputeSpy).toHaveBeenCalledWith(
        'disp-1',
        'Pickup photo clearly shows pre-existing wear.',
      );
    });
  });
});
