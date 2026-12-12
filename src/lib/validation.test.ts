import { describe, expect, it } from 'vitest';
import {
  campusEmailSchema,
  onboardingSchema,
  otpCodeSchema,
  suggestAdmissionFromEmail,
} from './validation';

describe('campusEmailSchema', () => {
  it('normalizes and accepts valid @poornima.edu.in emails', () => {
    const parsed = campusEmailSchema.parse('  2024BTechCSBTest10456@POORNIMA.EDU.IN  ');
    expect(parsed).toBe('2024btechcsbtest10456@poornima.edu.in');
  });

  it('rejects non-poornima domains and subdomains', () => {
    expect(campusEmailSchema.safeParse('user@gmail.com').success).toBe(false);
    expect(campusEmailSchema.safeParse('user@cs.poornima.edu.in').success).toBe(false);
    expect(campusEmailSchema.safeParse('').success).toBe(false);
  });
});

describe('otpCodeSchema', () => {
  it('accepts exactly 6 digits', () => {
    expect(otpCodeSchema.safeParse('482910').success).toBe(true);
    expect(otpCodeSchema.safeParse('48291').success).toBe(false);
    expect(otpCodeSchema.safeParse('48291a').success).toBe(false);
  });
});

describe('suggestAdmissionFromEmail', () => {
  it('extracts admission year and suggests academic year pill', () => {
    const dec2026 = new Date('2026-12-11T10:00:00Z');
    expect(suggestAdmissionFromEmail('2024btechcsbtest10456@poornima.edu.in', dec2026)).toEqual({
      admissionYear: 2024,
      suggestedYearLabel: '3rd Year',
    });

    const aug2026 = new Date('2026-08-15T10:00:00Z');
    expect(suggestAdmissionFromEmail('2026bca0001@poornima.edu.in', aug2026)).toEqual({
      admissionYear: 2026,
      suggestedYearLabel: '1st Year',
    });
  });

  it('returns nulls when email does not start with a valid year', () => {
    expect(suggestAdmissionFromEmail('faculty.admin@poornima.edu.in')).toEqual({
      admissionYear: null,
      suggestedYearLabel: null,
    });
  });
});

describe('onboardingSchema', () => {
  const validPayload = {
    displayName: 'Test Student',
    yearLabel: '3rd Year' as const,
    admissionYear: 2024,
    zoneId: '11111111-1111-4111-8111-111111111111',
    departmentId: '22222222-2222-4222-8222-222222222222',
    roomNumber: 'TEST-ROOM',
    isAdultConfirmed: true as const,
    termsAccepted: true as const,
  };

  it('accepts complete valid onboarding input', () => {
    const res = onboardingSchema.safeParse(validPayload);
    expect(res.success).toBe(true);
  });

  it('requires 18+ confirmation and terms acceptance', () => {
    expect(
      onboardingSchema.safeParse({ ...validPayload, isAdultConfirmed: false }).success,
    ).toBe(false);
    expect(
      onboardingSchema.safeParse({ ...validPayload, termsAccepted: false }).success,
    ).toBe(false);
  });
});
