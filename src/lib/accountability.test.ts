import { describe, expect, it } from 'vitest';
import {
  formatPolicyValueDisplay,
  meetsBorrowerTier,
  parsePolicyDraftValue,
} from './accountability';
import type { PolicyConfigItem } from '../types/database';

describe('formatPolicyValueDisplay & parsePolicyDraftValue', () => {
  const intItem: PolicyConfigItem = {
    key: 'max_active_borrows',
    value_json: 2,
    value_type: 'integer',
    description: 'Max concurrent borrows',
    min_int: 1,
    max_int: 20,
    updated_by: null,
    updated_at: '2026-12-12T00:00:00Z',
  };

  it('formats primitive and JSON policy values cleanly', () => {
    expect(formatPolicyValueDisplay(intItem)).toBe('2');
    expect(
      formatPolicyValueDisplay({
        ...intItem,
        key: 'reminder_schedule_hours',
        value_type: 'json',
        value_json: { before_due: [-24, 0], after_due: [24, 72] },
      }),
    ).toBe('{"before_due":[-24,0],"after_due":[24,72]}');
  });

  it('validates integer bounds and JSON object syntax accurately', () => {
    expect(parsePolicyDraftValue(intItem, '3')).toBe(3);
    expect(() => parsePolicyDraftValue(intItem, '0')).toThrow(/at least 1/i);
    expect(() => parsePolicyDraftValue(intItem, '99')).toThrow(/at most 20/i);
    expect(() => parsePolicyDraftValue(intItem, '2.5')).toThrow(/whole integer/i);

    const jsonItem = { key: 'reminder_schedule_hours', value_type: 'json' as const, min_int: null, max_int: null };
    expect(parsePolicyDraftValue(jsonItem, '{"before_due":[-24,0]}')).toEqual({
      before_due: [-24, 0],
    });
    expect(() => parsePolicyDraftValue(jsonItem, '[1,2]')).toThrow(/JSON object/i);
  });

  it('evaluates borrower trust tier hierarchy accurately', () => {
    expect(meetsBorrowerTier('New', 'New')).toBe(true);
    expect(meetsBorrowerTier('New', 'Regular')).toBe(false);
    expect(meetsBorrowerTier('Regular', 'Regular')).toBe(true);
    expect(meetsBorrowerTier('Regular', 'Trusted')).toBe(false);
    expect(meetsBorrowerTier('Trusted', 'Trusted')).toBe(true);
  });
});
