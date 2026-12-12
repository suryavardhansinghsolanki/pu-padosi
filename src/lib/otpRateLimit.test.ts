import { beforeEach, describe, expect, it } from 'vitest';
import { checkOtpRateLimit, clearOtpRateLimitForTest, recordOtpRequest } from './otpRateLimit';

describe('otpRateLimit', () => {
  beforeEach(() => {
    clearOtpRateLimitForTest();
  });

  it('enforces a 60-second cooldown between OTP requests', () => {
    const email = '2024btechcsb100@poornima.edu.in';
    const t0 = 1_700_000_000_000;

    expect(checkOtpRateLimit(email, t0).allowed).toBe(true);
    recordOtpRequest(email, t0);

    const blocked = checkOtpRateLimit(email, t0 + 15_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('cooldown');
    expect(blocked.waitSeconds).toBe(45);

    const afterCooldown = checkOtpRateLimit(email, t0 + 61_000);
    expect(afterCooldown.allowed).toBe(true);
  });

  it('caps OTP requests at 5 within a 15-minute window', () => {
    const email = '2024btechcsb101@poornima.edu.in';
    const t0 = 1_700_000_000_000;

    for (let i = 0; i < 5; i++) {
      recordOtpRequest(email, t0 + i * 70_000);
    }

    const capped = checkOtpRateLimit(email, t0 + 5 * 70_000);
    expect(capped.allowed).toBe(false);
    expect(capped.reason).toBe('window_cap');
  });
});
