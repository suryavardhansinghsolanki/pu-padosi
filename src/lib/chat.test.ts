import { describe, expect, it } from 'vitest';
import {
  isLoanChatUnlocked,
  isLoanChatWritable,
  maskSensitiveContactInfo,
} from './chat';

describe('maskSensitiveContactInfo', () => {
  it('masks Indian and international phone numbers and email addresses', () => {
    expect(maskSensitiveContactInfo('Call me at +91 12345-67890 please')).toBe(
      'Call me at [phone hidden] please',
    );
    expect(maskSensitiveContactInfo('My number is 1234567890')).toBe(
      'My number is [phone hidden]',
    );
    expect(maskSensitiveContactInfo('Mail me at friend@example.invalid tonight')).toBe(
      'Mail me at [email hidden] tonight',
    );
  });

  it('preserves normal campus meetup text and short durations', () => {
    expect(maskSensitiveContactInfo('Meet at Main Gate Hub at 10 AM for 2 days')).toBe(
      'Meet at Main Gate Hub at 10 AM for 2 days',
    );
  });
});

describe('loan chat lock states', () => {
  it('unlocks after acceptance and becomes read-only after return', () => {
    expect(isLoanChatUnlocked('requested')).toBe(false);
    expect(isLoanChatUnlocked('accepted')).toBe(true);
    expect(isLoanChatUnlocked('returned')).toBe(true);

    expect(isLoanChatWritable('accepted')).toBe(true);
    expect(isLoanChatWritable('handed_over')).toBe(true);
    expect(isLoanChatWritable('returned')).toBe(false);
    expect(isLoanChatWritable('cancelled')).toBe(false);
  });
});
