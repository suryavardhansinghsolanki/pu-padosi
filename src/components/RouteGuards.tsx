import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { Loader2, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/useAuth';
import { AppShell } from './AppShell';

function FullScreenLoader({ label = 'Loading campus session...' }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-pu-surface text-pu-navy">
      <Loader2 className="h-8 w-8 animate-spin" />
      <p className="text-sm font-medium">{label}</p>
    </div>
  );
}

export function GuestOnlyRoute({ children }: { children: ReactNode }) {
  const { session, profile, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (session && profile) {
    return <Navigate to={profile.onboarding_completed ? '/home' : '/onboarding'} replace />;
  }
  return <>{children}</>;
}

export function OnboardingRoute({ children }: { children: ReactNode }) {
  const { session, profile, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!session) return <Navigate to="/login" replace />;
  if (profile?.onboarding_completed) return <Navigate to="/home" replace />;
  return <>{children}</>;
}

export function VerifiedRoute({ children }: { children: ReactNode }) {
  const { session, profile, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!session) return <Navigate to="/login" replace />;
  if (!profile || !profile.onboarding_completed) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

export function AdminRoute({ children }: { children: ReactNode }) {
  const { session, profile, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!session) return <Navigate to="/login" replace />;
  if (!profile || !profile.onboarding_completed) {
    return <Navigate to="/onboarding" replace />;
  }
  if (profile.role !== 'admin') {
    return (
      <AppShell title="Access Restricted">
        <div className="mx-auto max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-card">
          <ShieldAlert className="mx-auto h-10 w-10 text-red-600" />
          <h1 className="mt-3 text-lg font-bold text-slate-900">Admin Access Required</h1>
          <p className="mt-1 text-sm text-slate-600">
            Your account has the <strong>student</strong> role. Only designated campus
            administrators can access the Admin Portal.
          </p>
        </div>
      </AppShell>
    );
  }
  return <>{children}</>;
}
