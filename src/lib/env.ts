export interface ClientEnv {
  appName: string;
  allowedEmailDomain: string;
  appUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  isSupabaseConfigured: boolean;
}

/**
 * Reads public Vite environment variables safely.
 * Returns `isSupabaseConfigured: false` when `.env.local` still has placeholders,
 * allowing Phase 0 setup checks and UI previews to render without crashing.
 */
export function getClientEnv(
  rawEnv: Record<string, string | undefined> = import.meta.env as Record<string, string | undefined>,
): ClientEnv {
  const supabaseUrl = (rawEnv.VITE_SUPABASE_URL ?? '').trim();
  const supabaseAnonKey = (rawEnv.VITE_SUPABASE_ANON_KEY ?? '').trim();

  const hasValidSupabaseUrl =
    supabaseUrl.startsWith('https://') && !supabaseUrl.includes('YOUR_PROJECT_REF');
  const hasValidAnonKey =
    supabaseAnonKey.length > 20 && !supabaseAnonKey.includes('YOUR_SUPABASE_ANON_KEY');

  return {
    appName: (rawEnv.VITE_APP_NAME ?? 'PU Padosi').trim() || 'PU Padosi',
    allowedEmailDomain:
      (rawEnv.VITE_ALLOWED_EMAIL_DOMAIN ?? 'poornima.edu.in').trim().toLowerCase() ||
      'poornima.edu.in',
    appUrl: (rawEnv.VITE_APP_URL ?? 'http://localhost:5173').trim() || 'http://localhost:5173',
    supabaseUrl,
    supabaseAnonKey,
    isSupabaseConfigured: hasValidSupabaseUrl && hasValidAnonKey,
  };
}

const CAMPUS_LOCAL_PART_REGEX = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;

/**
 * Normalizes and validates that a student/admin email ends strictly in `@poornima.edu.in`
 * and uses a safe campus local-part (blocking `+alias` farming, query tricks, and whitespace).
 */
export function isAllowedCampusEmail(email: string, allowedDomain = 'poornima.edu.in'): boolean {
  const normalized = email.trim().toLowerCase();
  const parts = normalized.split('@');
  if (parts.length !== 2) return false;
  const [localPart, domain] = parts;
  if (!localPart || localPart.length > 64 || localPart.includes('..')) return false;
  if (!CAMPUS_LOCAL_PART_REGEX.test(localPart)) return false;
  return domain === allowedDomain.trim().toLowerCase();
}
