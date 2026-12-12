import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ChatPage } from './ChatPage';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'u-borrower', email: 'student@poornima.edu.in' },
    profile: { id: 'u-borrower', role: 'student', display_name: 'Ishu' },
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
      id: 'loan-closed',
      listing_id: 'l1',
      request_id: null,
      lender_id: 'u-lender',
      borrower_id: 'u-borrower',
      item_title: 'Lab Coat',
      meetup_point_id: null,
      borrower_note: '',
      status: 'returned',
      due_at: '2026-12-10T10:00:00Z',
      accepted_at: null,
      handed_over_at: null,
      returned_at: '2026-12-10T09:00:00Z',
      dispute_reason: null,
      created_at: '2026-12-09T10:00:00Z',
      updated_at: '2026-12-10T09:00:00Z',
      lender: { id: 'u-lender', display_name: 'Rohan' },
      borrower: { id: 'u-borrower', display_name: 'Ishu' },
    },
  ]),
}));

vi.mock('../lib/chat', async () => {
  const actual = await vi.importActual<typeof import('../lib/chat')>('../lib/chat');
  return {
    ...actual,
    fetchLoanMessages: vi.fn().mockResolvedValue([
      {
        id: 'm1',
        loan_id: 'loan-closed',
        sender_id: 'u-lender',
        body_masked: 'Meet at Central Library, contact [phone hidden]',
        created_at: '2026-12-09T11:00:00Z',
      },
    ]),
    subscribeToLoanMessages: vi.fn().mockReturnValue(() => {}),
  };
});

describe('ChatPage', () => {
  it('renders masked messages and locks composer when loan is returned', async () => {
    render(
      <MemoryRouter initialEntries={['/chat/loan-closed']}>
        <Routes>
          <Route path="/chat/:loanId" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/Meet at Central Library, contact \[phone hidden\]/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Chat is now read-only/i)).toBeInTheDocument();
  });
});
