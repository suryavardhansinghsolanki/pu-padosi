import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { QrHandoverPanel } from './QrHandoverPanel';
import type { HandoverRecord, Loan } from '../types/database';

const attestSpy = vi.fn().mockResolvedValue({});

vi.mock('../lib/loans', async () => {
  const actual = await vi.importActual<typeof import('../lib/loans')>('../lib/loans');
  return {
    ...actual,
    lenderAttestPickup: (...args: unknown[]) => attestSpy(...args),
  };
});

describe('QrHandoverPanel Phase 2 checklist & fallback', () => {
  const baseLoan: Loan = {
    id: 'loan-1',
    listing_id: 'list-1',
    request_id: null,
    lender_id: 'lender-1',
    borrower_id: 'borrower-1',
    item_title: 'Casio Scientific Calculator',
    estimated_value_inr: 1000,
    accessories_snapshot: ['Slide Cover', 'Spare Battery'],
    meetup_point_id: 'mp-1',
    borrower_note: '',
    status: 'accepted',
    due_at: '2026-12-20T10:00:00Z',
    accepted_at: '2026-12-12T10:00:00Z',
    handed_over_at: null,
    returned_at: null,
    dispute_reason: null,
    created_at: '2026-12-12T09:00:00Z',
    updated_at: '2026-12-12T10:00:00Z',
  };

  const savedHandover: HandoverRecord = {
    id: 'ho-1',
    loan_id: 'loan-1',
    phase: 'pickup',
    method: 'qr',
    lender_photo_path: 'loan-1/pickup-lender-123.jpg',
    lender_photo_at: '2026-12-12T10:05:00Z',
    borrower_photo_path: null,
    borrower_photo_at: null,
    confirmed_at: null,
    lenderPhotoUrl: 'https://example.com/photo.jpg',
  };

  it('requires accessories and photo angles before generating QR or triggering attested fallback', async () => {
    const onCompleted = vi.fn().mockResolvedValue(undefined);
    render(
      <QrHandoverPanel
        loan={baseLoan}
        phase="pickup"
        isLender={true}
        existingHandover={savedHandover}
        onCompleted={onCompleted}
      />,
    );

    const qrBtn = screen.getByRole('button', { name: /Generate 2-Min Handover QR/i });
    const fallbackTrigger = screen.getByRole('button', {
      name: /Borrower won't scan QR\? Confirm Handed Over/i,
    });

    expect(qrBtn).toBeDisabled();
    expect(fallbackTrigger).toBeDisabled();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText(/Full item overview photo/i));
    await user.click(screen.getByLabelText(/Close-up of condition/i));
    await user.click(screen.getByLabelText('Slide Cover'));
    await user.click(screen.getByLabelText('Spare Battery'));

    expect(qrBtn).toBeEnabled();
    expect(fallbackTrigger).toBeEnabled();

    await user.click(fallbackTrigger);
    await user.click(screen.getByRole('button', { name: /^Confirm Handed Over$/i }));

    await waitFor(() => {
      expect(attestSpy).toHaveBeenCalledWith(
        'loan-1',
        'loan-1/pickup-lender-123.jpg',
        ['Slide Cover', 'Spare Battery'],
        ['overview', 'detail'],
      );
    });
  });
});
