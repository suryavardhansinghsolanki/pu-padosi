import { describe, expect, it } from 'vitest';
import { getClientEnv, isAllowedCampusEmail } from './env';

describe('getClientEnv', () => {
  it('returns safe defaults when env vars are missing or placeholders', () => {
    const env = getClientEnv({
      VITE_SUPABASE_URL: 'https://YOUR_PROJECT_REF.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'YOUR_SUPABASE_ANON_KEY',
    });

    expect(env.appName).toBe('PU Padosi');
    expect(env.allowedEmailDomain).toBe('poornima.edu.in');
    expect(env.isSupabaseConfigured).toBe(false);
  });

  it('detects configured Supabase credentials when valid', () => {
    const env = getClientEnv({
      VITE_SUPABASE_URL: 'https://abcdefg.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid_payload_example',
    });

    expect(env.isSupabaseConfigured).toBe(true);
  });
});

describe('isAllowedCampusEmail', () => {
  it('accepts valid poornima.edu.in emails with whitespace or uppercase', () => {
    expect(isAllowedCampusEmail('  student.test@poornima.edu.in ')).toBe(true);
    expect(isAllowedCampusEmail('student.test@poornima.edu.in')).toBe(true);
  });

  it('rejects non-poornima domains, plus-aliases, query tricks, and malformed addresses', () => {
    expect(isAllowedCampusEmail('student@gmail.com')).toBe(false);
    expect(isAllowedCampusEmail('fake@sub.poornima.edu.in')).toBe(false);
    expect(isAllowedCampusEmail('x@poornima.edu.in.evil.com')).toBe(false);
    expect(isAllowedCampusEmail('evil.com?@poornima.edu.in')).toBe(false);
    expect(isAllowedCampusEmail('student+farm@poornima.edu.in')).toBe(false);
    expect(isAllowedCampusEmail('foo..bar@poornima.edu.in')).toBe(false);
    expect(isAllowedCampusEmail('foo\tbar@poornima.edu.in')).toBe(false);
    expect(isAllowedCampusEmail('not-an-email')).toBe(false);
    expect(isAllowedCampusEmail('@poornima.edu.in')).toBe(false);
  });
});
