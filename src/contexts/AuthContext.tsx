import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Session } from '@supabase/supabase-js';
import { getClientEnv, isAllowedCampusEmail } from '../lib/env';
import { requireSupabase, supabase } from '../lib/supabase';
import { checkOtpRateLimit, recordOtpRequest } from '../lib/otpRateLimit';
import { normalizeCampusEmail, type OnboardingFormValues } from '../lib/validation';
import type { Profile } from '../types/database';
import { AuthContext, type AuthContextValue } from './authContextStore';

export function AuthProvider({ children }: { children: ReactNode }) {
  const env = getClientEnv();
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [karmaBalance, setKarmaBalance] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(Boolean(supabase));
  const [authError, setAuthError] = useState<string | null>(null);

  const loadUserProfile = useCallback(async (currentSession: Session | null) => {
    if (!currentSession || !supabase) {
      setProfile(null);
      setKarmaBalance(0);
      return;
    }

    const email = normalizeCampusEmail(currentSession.user.email ?? '');
    if (!isAllowedCampusEmail(email, env.allowedEmailDomain)) {
      // Layer 1 defense-in-depth: immediately sign out any invalid domain session
      await supabase.auth.signOut();
      setSession(null);
      setProfile(null);
      setKarmaBalance(0);
      setAuthError(`Only @${env.allowedEmailDomain} email addresses are allowed.`);
      return;
    }

    const { data: profileData, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', currentSession.user.id)
      .maybeSingle<Profile>();

    if (profileError) {
      setAuthError(profileError.message);
      setProfile(null);
      return;
    }

    if (profileData?.deleted_at || profileData?.is_suspended) {
      await supabase.auth.signOut({ scope: 'global' });
      setSession(null);
      setProfile(null);
      setKarmaBalance(0);
      setAuthError(
        profileData.deleted_at
          ? 'This account has been deleted.'
          : 'Your account has been suspended by campus moderators.',
      );
      return;
    }

    setProfile(profileData ?? null);

    const { data: karmaData } = await supabase.rpc('get_my_karma_balance');
    setKarmaBalance(typeof karmaData === 'number' ? karmaData : 0);
  }, [env.allowedEmailDomain]);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;

    supabase.auth.getSession().then(async ({ data, error }) => {
      if (!mounted) return;
      if (error) {
        setAuthError(error.message);
      }
      setSession(data.session ?? null);
      await loadUserProfile(data.session ?? null);
      if (mounted) setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      void loadUserProfile(nextSession).finally(() => {
        if (mounted) setLoading(false);
      });
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadUserProfile]);

  const sendEmailOtp = useCallback(
    async (rawEmail: string): Promise<{ ok: boolean; error?: string }> => {
      setAuthError(null);
      const email = normalizeCampusEmail(rawEmail);
      if (!isAllowedCampusEmail(email, env.allowedEmailDomain)) {
        const msg = `Only @${env.allowedEmailDomain} university email IDs are permitted.`;
        setAuthError(msg);
        return { ok: false, error: msg };
      }

      const rate = checkOtpRateLimit(email);
      if (!rate.allowed) {
        const msg =
          rate.reason === 'cooldown'
            ? `Please wait ${rate.waitSeconds}s before requesting another OTP.`
            : `Too many OTP requests. Try again in ${Math.ceil(rate.waitSeconds / 60)} min.`;
        setAuthError(msg);
        return { ok: false, error: msg };
      }

      try {
        const client = requireSupabase();
        const { error } = await client.auth.signInWithOtp({
          email,
          options: {
            shouldCreateUser: true,
          },
        });
        if (error) {
          setAuthError(error.message);
          return { ok: false, error: error.message };
        }
        recordOtpRequest(email);
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to send OTP.';
        setAuthError(msg);
        return { ok: false, error: msg };
      }
    },
    [env.allowedEmailDomain],
  );

  const verifyEmailOtp = useCallback(
    async (rawEmail: string, token: string): Promise<{ ok: boolean; error?: string }> => {
      setAuthError(null);
      const email = normalizeCampusEmail(rawEmail);
      if (!isAllowedCampusEmail(email, env.allowedEmailDomain)) {
        const msg = `Only @${env.allowedEmailDomain} university email IDs are permitted.`;
        setAuthError(msg);
        return { ok: false, error: msg };
      }

      try {
        const client = requireSupabase();
        const { data, error } = await client.auth.verifyOtp({
          email,
          token: token.trim(),
          type: 'email',
        });
        if (error) {
          setAuthError(error.message);
          return { ok: false, error: error.message };
        }
        setSession(data.session ?? null);
        await loadUserProfile(data.session ?? null);
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'OTP verification failed.';
        setAuthError(msg);
        return { ok: false, error: msg };
      }
    },
    [env.allowedEmailDomain, loadUserProfile],
  );

  const signInWithPassword = useCallback(
    async (rawEmail: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      setAuthError(null);
      const email = normalizeCampusEmail(rawEmail);
      if (!isAllowedCampusEmail(email, env.allowedEmailDomain)) {
        const msg = `Only @${env.allowedEmailDomain} university email IDs are permitted.`;
        setAuthError(msg);
        return { ok: false, error: msg };
      }

      try {
        const client = requireSupabase();
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) {
          setAuthError(error.message);
          return { ok: false, error: error.message };
        }
        setSession(data.session ?? null);
        await loadUserProfile(data.session ?? null);
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sign-in failed.';
        setAuthError(msg);
        return { ok: false, error: msg };
      }
    },
    [env.allowedEmailDomain, loadUserProfile],
  );

  const completeOnboarding = useCallback(
    async (values: OnboardingFormValues): Promise<{ ok: boolean; error?: string }> => {
      setAuthError(null);
      try {
        const client = requireSupabase();
        const { data, error } = await client.rpc('complete_onboarding', {
          p_display_name: values.displayName,
          p_year_label: values.yearLabel,
          p_admission_year: values.admissionYear,
          p_zone_id: values.zoneId,
          p_department_id: values.departmentId,
          p_room_number: values.roomNumber ?? null,
          p_is_adult_confirmed: values.isAdultConfirmed,
          p_terms_accepted: values.termsAccepted,
        });

        if (error) {
          setAuthError(error.message);
          return { ok: false, error: error.message };
        }

        const payload = data as { profile?: Profile; karma_balance?: number } | null;
        if (payload?.profile) {
          setProfile(payload.profile);
        }
        if (typeof payload?.karma_balance === 'number') {
          setKarmaBalance(payload.karma_balance);
        } else {
          await loadUserProfile(session);
        }

        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not complete onboarding.';
        setAuthError(msg);
        return { ok: false, error: msg };
      }
    },
    [loadUserProfile, session],
  );

  const refreshProfile = useCallback(async () => {
    await loadUserProfile(session);
  }, [loadUserProfile, session]);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut({ scope: 'global' });
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys().catch(() => []);
      await Promise.all(
        keys
          .filter((key) => !key.startsWith('workbox-precache'))
          .map((key) => caches.delete(key)),
      );
    }
    setSession(null);
    setProfile(null);
    setKarmaBalance(0);
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      karmaBalance,
      loading,
      isConfigured: env.isSupabaseConfigured,
      authError,
      clearAuthError,
      sendEmailOtp,
      verifyEmailOtp,
      signInWithPassword,
      completeOnboarding,
      refreshProfile,
      signOut,
    }),
    [
      authError,
      clearAuthError,
      completeOnboarding,
      env.isSupabaseConfigured,
      karmaBalance,
      loading,
      profile,
      refreshProfile,
      sendEmailOtp,
      session,
      signInWithPassword,
      signOut,
      verifyEmailOtp,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
