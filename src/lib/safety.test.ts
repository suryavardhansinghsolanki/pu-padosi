import { describe, expect, it } from 'vitest';
import { detectPaymentPattern, isFreeSharingMode, REPORT_REASONS } from './safety';

describe('Phase 6 Money Safeguard helpers', () => {
  it('includes Asked for money / payment in report reasons', () => {
    expect(REPORT_REASONS).toContain('Asked for money / payment');
  });

  it('detects common payment terms, ₹, and UPI handles gently', () => {
    expect(detectPaymentPattern('Send ₹50 via gpay please')).toBe(true);
    expect(detectPaymentPattern('Pay on 9876543210@ybl or Paytm')).toBe(true);
    expect(detectPaymentPattern('Meet at Central Library at 2pm')).toBe(false);
  });

  it('scopes free-only safeguard banners to free modes and Ask-First loans', () => {
    expect(isFreeSharingMode('give_free')).toBe(true);
    expect(isFreeSharingMode('lend_free')).toBe(true);
    expect(isFreeSharingMode(null)).toBe(true);
    expect(isFreeSharingMode('lend_paid')).toBe(false);
    expect(isFreeSharingMode('sell')).toBe(false);
  });
});
