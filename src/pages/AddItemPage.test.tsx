import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AddItemPage } from './AddItemPage';

vi.mock('../contexts/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', email: 'student@poornima.edu.in' },
    profile: { id: 'user-1', role: 'student', display_name: 'Ishu' },
    karmaBalance: 50,
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/notifications', () => ({
  syncLoanReminders: vi.fn().mockResolvedValue(0),
  fetchMyNotifications: vi.fn().mockResolvedValue([]),
  subscribeToNotificationsRealtime: vi.fn().mockReturnValue(() => {}),
}));

describe('AddItemPage', () => {
  it('displays prohibited-items safety rule and blocks prohibited keywords', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AddItemPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/Campus Safety Rule — Prohibited Items/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Included Accessories Checklist/i)).not.toBeInTheDocument();

    const titleInput = screen.getByLabelText(/Item Title/i);
    await user.type(titleInput, 'Paracetamol medicine');

    expect(await screen.findByText(/Blocked keyword detected/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Post Resource/i })).toBeDisabled();
  });

  it('dynamically updates duration and price inputs for Give Free, Lend (Free/Paid), and Sell', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AddItemPage />
      </MemoryRouter>,
    );

    // Default is Lend -> Free Lend -> shows Estimated Original Value input and duration presets
    expect(screen.getByLabelText(/Estimated Original Value \(₹\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Custom Date/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Custom Date/i }));
    expect(screen.getByLabelText(/Available Until/i)).toBeInTheDocument();

    // Paid (Rent) shows Rental Price input alongside durations; entering 0 switches to Free Lend
    await user.click(screen.getByRole('button', { name: /Paid \(Rent\)/i }));
    const rentPriceInput = screen.getByLabelText(/Rental Price \(₹\)/i);
    expect(rentPriceInput).toBeInTheDocument();
    await user.type(rentPriceInput, '0');
    expect(screen.queryByLabelText(/Rental Price \(₹\)/i)).not.toBeInTheDocument();
    expect(screen.getByText(/automatically switched to Free Lend/i)).toBeInTheDocument();

    // Give Free shows only Lifetime duration and hides price input
    await user.click(screen.getByRole('button', { name: /^Give Free$/i }));
    expect(screen.getByRole('button', { name: /^Lifetime$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /14 Days/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Rental Price/i)).not.toBeInTheDocument();

    // Sell shows Selling Price input and only Lifetime duration
    await user.click(screen.getByRole('button', { name: /^Sell$/i }));
    const sellPriceInput = screen.getByLabelText(/Selling Price \(₹\)/i);
    expect(sellPriceInput).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Lifetime$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Custom Date/i })).not.toBeInTheDocument();

    // Entering 0 in Sell price automatically switches to Give Free (Lifetime)
    await user.type(sellPriceInput, '0');
    expect(screen.queryByLabelText(/Selling Price \(₹\)/i)).not.toBeInTheDocument();
    expect(screen.getByText(/automatically switched to Give Free/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Lifetime$/i })).toBeInTheDocument();
  });

  it('opens Full HD live camera with Flash, Flip, and Auto Lighting directly on Add Photo click', async () => {
    const mockStop = vi.fn();
    const applyConstraintsMock = vi.fn().mockResolvedValue(undefined);
    const getUserMediaMock = vi.fn().mockResolvedValue({
      getVideoTracks: () => [
        {
          stop: mockStop,
          getCapabilities: () => ({
            torch: true,
            focusMode: ['continuous'],
            exposureMode: ['continuous'],
            whiteBalanceMode: ['continuous'],
          }),
          applyConstraints: applyConstraintsMock,
          getSettings: () => ({ width: 1920, height: 1080 }),
        },
      ],
      getTracks: () => [{ stop: mockStop }],
    });
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const origMediaDevices = navigator.mediaDevices;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });

    try {
      const user = userEvent.setup();
      render(
        <MemoryRouter>
          <AddItemPage />
        </MemoryRouter>,
      );

      expect(screen.queryByTestId('photo-file-input')).not.toBeInTheDocument();
      expect(screen.queryByTestId('photo-folder-input')).not.toBeInTheDocument();
      expect(screen.getByTestId('photo-camera-input')).toHaveAttribute('capture', 'environment');

      await user.click(screen.getByRole('button', { name: /Add Photo/i }));

      expect(screen.getByRole('dialog', { name: /Shoot Item Photo/i })).toBeInTheDocument();
      expect(getUserMediaMock).toHaveBeenCalledWith(
        expect.objectContaining({
          audio: false,
          video: expect.objectContaining({
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920, min: 1280 },
            height: { ideal: 1080, min: 720 },
          }),
        }),
      );
      expect(await screen.findByText(/1920×1080 HD/i)).toBeInTheDocument();
      expect(applyConstraintsMock).toHaveBeenCalledWith({
        advanced: [
          {
            focusMode: 'continuous',
            exposureMode: 'continuous',
            whiteBalanceMode: 'continuous',
          },
        ],
      });

      // Toggle Flash On
      const flashBtn = screen.getByRole('button', { name: /Turn Flash On/i });
      expect(flashBtn).toBeEnabled();
      await user.click(flashBtn);
      expect(applyConstraintsMock).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
      expect(screen.getByRole('button', { name: /Turn Flash Off/i })).toBeInTheDocument();

      // Flip Camera switches to user-facing Full HD lens
      await user.click(screen.getByRole('button', { name: /Flip Camera/i }));
      expect(getUserMediaMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          audio: false,
          video: expect.objectContaining({
            facingMode: { ideal: 'user' },
            width: { ideal: 1920, min: 1280 },
            height: { ideal: 1080, min: 720 },
          }),
        }),
      );

      expect(screen.getByRole('button', { name: /Native Camera/i })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Close camera/i }));
      expect(screen.queryByRole('dialog', { name: /Shoot Item Photo/i })).not.toBeInTheDocument();
      expect(mockStop).toHaveBeenCalled();
    } finally {
      playSpy.mockRestore();
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: origMediaDevices,
      });
    }
  });
});
