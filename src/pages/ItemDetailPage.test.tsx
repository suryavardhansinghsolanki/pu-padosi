import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { BorrowEligibility } from '../types/database';
import { ItemDetailPage } from './ItemDetailPage';

let mockEligibility: BorrowEligibility = {
  allowed: true,
  reasons: [] as string[],
  blocking_sanction: null,
  overdue_count: 0,
  active_borrows: 0,
  max_active_borrows: 2,
  completed_returns: 0,
  new_user_loans_required: 2,
  is_full_access: false,
  max_allowed_value_inr: 500,
  available_karma: 50,
  held_karma: 0,
};

let mockListingValue = 1200;

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'borrower-1', email: '2025btech@poornima.edu.in' },
    profile: { id: 'borrower-1', role: 'student', display_name: 'New Padosi' },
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
    zones: [{ id: 'z-1', name: 'Boys Hostel H-1' }],
    departments: [{ id: 'd-1', program: 'B.Tech', faculty: 'CS' }],
    meetupPoints: [{ id: 'mp-1', name: 'Main Gate Hub' }],
  }),
}));

vi.mock('../lib/accountability', () => ({
  fetchMyBorrowEligibility: vi.fn().mockImplementation(() => Promise.resolve(mockEligibility)),
}));

vi.mock('../lib/listings', async () => {
  const actual = await vi.importActual<typeof import('../lib/listings')>('../lib/listings');
  return {
    ...actual,
    fetchMyWishlistIds: vi.fn().mockResolvedValue(new Set<string>()),
    fetchListingById: vi.fn().mockImplementation(() =>
      Promise.resolve({
        id: 'list-1',
        owner_id: 'owner-1',
        title: 'Casio Scientific Kit',
        category: 'Electronics',
        description: 'Great condition',
        condition: 'Good',
        listing_mode: 'lend_free',
        price_inr: null,
        estimated_value_inr: mockListingValue,
        is_lifetime: false,
        available_until: null,
        max_duration_hours: 24,
        is_available: true,
        is_hidden: false,
        photo_paths: [],
        photoUrls: [],
        created_at: '2026-12-12T00:00:00Z',
        updated_at: '2026-12-12T00:00:00Z',
        owner: {
          id: 'owner-1',
          display_name: 'Lender One',
          karma_balance: 75,
          zone_id: 'z-1',
          department_id: 'd-1',
          year_label: '3rd Year',
        },
      }),
    ),
  };
});

function renderItemPage() {
  return render(
    <MemoryRouter initialEntries={['/items/list-1']}>
      <Routes>
        <Route path="/items/:id" element={<ItemDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ItemDetailPage Phase 3 borrow eligibility gates', () => {
  it('shows overdue borrow lock notice and disables Request Item when borrower is locked', async () => {
    mockListingValue = 300;
    mockEligibility = {
      ...mockEligibility,
      allowed: false,
      overdue_count: 1,
      reasons: ['Automatic borrow lock: return overdue item first to unlock borrowing.'],
    };

    renderItemPage();
    expect(await screen.findByText(/Borrowing Currently Paused/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Automatic borrow lock: return overdue item first/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Request Item/i })).toBeDisabled();
  });

  it('explains new-member value tier limit cleanly for items above low tier max', async () => {
    mockListingValue = 1500;
    mockEligibility = {
      ...mockEligibility,
      allowed: true,
      overdue_count: 0,
      completed_returns: 1,
      new_user_loans_required: 2,
      is_full_access: false,
      max_allowed_value_inr: 500,
      reasons: [],
    };

    renderItemPage();
    expect(await screen.findByText(/New-Member Tier Limit \(Up to ₹500\)/i)).toBeInTheDocument();
    expect(screen.getByText(/1\/2/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Request Item/i })).toBeDisabled();
  });

  it('allows requesting a low-tier item when eligible', async () => {
    mockListingValue = 300;
    mockEligibility = {
      ...mockEligibility,
      allowed: true,
      overdue_count: 0,
      completed_returns: 0,
      new_user_loans_required: 2,
      is_full_access: false,
      max_allowed_value_inr: 500,
      reasons: [],
    };

    renderItemPage();
    const requestBtn = await screen.findByRole('button', { name: /Request Item/i });
    expect(requestBtn).toBeEnabled();
    expect(screen.getByText(/Karma Stake \(Low Tier\)/i)).toBeInTheDocument();
    expect(screen.getByText(/5 Karma/i)).toBeInTheDocument();
  });

  it('blocks Request Item when available Karma is below the required stake', async () => {
    mockListingValue = 5000;
    mockEligibility = {
      ...mockEligibility,
      allowed: true,
      overdue_count: 0,
      completed_returns: 3,
      is_full_access: true,
      max_allowed_value_inr: null,
      available_karma: 10,
      held_karma: 40,
      reasons: [],
    };

    renderItemPage();
    expect(await screen.findByText(/Karma Stake \(High Tier\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Need 20 more available Karma to request this item/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Request Item/i })).toBeDisabled();
  });
});
