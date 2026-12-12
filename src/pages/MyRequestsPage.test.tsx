import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { MyRequestsPage } from './MyRequestsPage';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-borrower', email: 'student@poornima.edu.in' },
    profile: { id: 'user-borrower', role: 'student', display_name: 'Ishu' },
    karmaBalance: 50,
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/notifications', () => ({
  syncLoanReminders: vi.fn().mockResolvedValue(0),
  fetchMyNotifications: vi.fn().mockResolvedValue([]),
  subscribeToNotificationsRealtime: vi.fn().mockReturnValue(() => {}),
}));

vi.mock('../lib/loans', () => ({
  fetchMyLoans: vi.fn().mockResolvedValue([
    {
      id: 'loan-1',
      listing_id: 'list-1',
      request_id: null,
      lender_id: 'user-lender',
      borrower_id: 'user-borrower',
      item_title: 'DBMS Notes',
      meetup_point_id: null,
      borrower_note: '',
      status: 'accepted',
      due_at: '2026-12-15T10:00:00Z',
      accepted_at: null,
      handed_over_at: null,
      returned_at: null,
      dispute_reason: null,
      created_at: '2026-12-11T10:00:00Z',
      updated_at: '2026-12-11T10:00:00Z',
      lender: { id: 'user-lender', display_name: 'Rohan', karma_balance: 75 },
      borrower: { id: 'user-borrower', display_name: 'Ishu', karma_balance: 50 },
    },
    {
      id: 'loan-2',
      listing_id: 'list-2',
      request_id: null,
      lender_id: 'user-borrower',
      borrower_id: 'user-other',
      item_title: 'Scientific Calculator',
      meetup_point_id: null,
      borrower_note: '',
      status: 'returned',
      due_at: '2026-12-10T10:00:00Z',
      accepted_at: null,
      handed_over_at: null,
      returned_at: '2026-12-10T09:30:00Z',
      dispute_reason: null,
      created_at: '2026-12-09T10:00:00Z',
      updated_at: '2026-12-10T09:30:00Z',
      lender: { id: 'user-borrower', display_name: 'Ishu', karma_balance: 50 },
      borrower: { id: 'user-other', display_name: 'Aman', karma_balance: 60 },
    },
  ]),
}));

describe('MyRequestsPage', () => {
  it('filters between Borrowed and Lent tabs', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <MyRequestsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('DBMS Notes')).toBeInTheDocument();
    expect(screen.queryByText('Scientific Calculator')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Lent/i }));
    expect(await screen.findByText('Scientific Calculator')).toBeInTheDocument();
    expect(screen.queryByText('DBMS Notes')).not.toBeInTheDocument();
  });
});
