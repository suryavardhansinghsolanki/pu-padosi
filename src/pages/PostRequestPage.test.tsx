import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PostRequestPage } from './PostRequestPage';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', email: 'student@poornima.edu.in' },
    profile: { id: 'user-1', role: 'student', display_name: 'Ishu', zone_id: 'z-1' },
    karmaBalance: 50,
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/campusConfig', () => ({
  fetchCampusConfig: vi.fn().mockResolvedValue({
    zones: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Boys Hostel H-1' }],
    departments: [],
    meetupPoints: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Central Library' }],
  }),
}));

describe('PostRequestPage', () => {
  it('blocks prohibited item requests and displays mode switcher', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <PostRequestPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/Ask-First Community Rule/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Lend an Item/i })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/What do you need/i), 'Need my friend passport');
    expect(await screen.findByText(/Blocked keyword detected/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Post Live Request/i })).toBeDisabled();
  });
});
