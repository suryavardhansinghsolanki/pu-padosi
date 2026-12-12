import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ProfilePage } from './ProfilePage';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'u1', email: 'student@poornima.edu.in' },
    profile: {
      id: 'u1',
      email: 'student@poornima.edu.in',
      display_name: 'Test Student',
      role: 'student',
      year_label: '3rd Year',
      zone_id: 'z1',
      department_id: 'd1',
      room_number: 'TEST-ROOM',
    },
    karmaBalance: 85,
    refreshProfile: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/campusConfig', () => ({
  fetchCampusConfig: vi.fn().mockResolvedValue({
    zones: [{ id: 'z1', name: 'Boys Hostel H-1' }],
    departments: [{ id: 'd1', program: 'B.Tech', faculty: 'Faculty of CSE' }],
    meetupPoints: [],
  }),
}));

vi.mock('../lib/karma', async () => {
  const actual = await vi.importActual<typeof import('../lib/karma')>('../lib/karma');
  return {
    ...actual,
    fetchMyTrustSummary: vi.fn().mockResolvedValue({
      karma_balance: 70,
      available_karma: 70,
      held_karma: 15,
      total_karma: 85,
      karma_30d: 85,
      loans_given: 1,
      loans_taken: 3,
      lend_borrow_balance: -2,
      active_listings_count: 1,
      on_time_streak: 2,
      badges: ['first_lend', 'top_contributor'],
    }),
    fetchMyKarmaLedger: vi.fn().mockResolvedValue([
      {
        id: 'k1',
        user_id: 'u1',
        delta: 50,
        entry_type: 'award_penalty',
        reason_code: 'starter_bonus',
        description: 'Welcome to PU Padosi!',
        ref_type: 'profile',
        ref_id: 'u1',
        created_at: '2026-12-11T10:00:00Z',
      },
      {
        id: 'k2',
        user_id: 'u1',
        delta: -15,
        entry_type: 'hold',
        hold_group_id: 'l1',
        reason_code: 'stake_hold',
        description: 'Stake held for Scientific Calculator',
        ref_type: 'loan',
        ref_id: 'l1',
        created_at: '2026-12-11T12:00:00Z',
      },
    ]),
  };
});

vi.mock('../lib/listings', () => ({
  fetchMyListings: vi.fn().mockResolvedValue([]),
}));

vi.mock('../lib/notifications', () => ({
  syncLoanReminders: vi.fn().mockResolvedValue(0),
  fetchMyNotifications: vi.fn().mockResolvedValue([]),
  subscribeToNotificationsRealtime: vi.fn().mockReturnValue(() => {}),
}));

describe('ProfilePage', () => {
  it('renders Karma credits, streak, badges, balance nudge, and ledger history', async () => {
    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/On-Time Streak: 2/i)).toBeInTheDocument();
    expect(screen.getByText(/Available: 70 • Held Stake: 15/i)).toBeInTheDocument();
    expect(screen.getByText(/Karma Ledger — Why Did My Karma Change\?/i)).toBeInTheDocument();
    expect(screen.getByText('Held Stake')).toBeInTheDocument();
    expect(screen.getByText(/-15 held/i)).toBeInTheDocument();
    expect(screen.getByText(/Stake held for Scientific Calculator/i)).toBeInTheDocument();
    expect(screen.getByText(/Lend-Borrow Balance: -2/i)).toBeInTheDocument();
    expect(
      screen.getByText(/You've borrowed 3 times — list 1–2 items to help your Padosis!/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Welcome to PU Padosi!/i)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Delete Account/i }));
    const confirmBtn = screen.getByRole('button', { name: /Confirm Permanent Deletion/i });
    expect(confirmBtn).toBeDisabled();
    await user.type(screen.getByLabelText(/Type DELETE/i), 'DELETE');
    expect(confirmBtn).toBeEnabled();
  });
});
