import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { LoginPage } from './LoginPage';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    isConfigured: true,
    authError: null,
    clearAuthError: vi.fn(),
    sendEmailOtp: vi.fn().mockResolvedValue({ ok: true }),
    verifyEmailOtp: vi.fn().mockResolvedValue({ ok: true }),
    signInWithPassword: vi.fn().mockResolvedValue({ ok: true }),
  }),
}));

describe('LoginPage', () => {
  it('renders Poornima logo, campus photo, and rejects non-poornima emails', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(screen.getByAltText(/Poornima University Official Logo/i)).toBeInTheDocument();
    expect(screen.getByAltText(/Poornima University Campus/i)).toBeInTheDocument();

    const emailInput = screen.getByLabelText(/Poornima University Email ID/i);
    expect(emailInput).toHaveAttribute('placeholder', '@poornima.edu.in');
    await user.type(emailInput, 'student@gmail.com');
    await user.click(screen.getByRole('button', { name: /Send 6-Digit Email OTP/i }));

    expect(
      await screen.findByText(/Only @poornima\.edu\.in university email IDs are permitted/i),
    ).toBeInTheDocument();
  });

  it('switches to Admin Login tab cleanly', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('tab', { name: /Admin Login/i }));
    expect(screen.getByLabelText(/Admin Email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Password/i)).toBeInTheDocument();
  });
});
