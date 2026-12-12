import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider } from './contexts/AuthContext';
import {
  AdminRoute,
  GuestOnlyRoute,
  OnboardingRoute,
  VerifiedRoute,
} from './components/RouteGuards';
import { SplashPage } from './pages/SplashPage';

const LoginPage = lazy(() =>
  import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const OnboardingPage = lazy(() =>
  import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })),
);
const HomePage = lazy(() =>
  import('./pages/HomePage').then((m) => ({ default: m.HomePage })),
);
const ExplorePage = lazy(() =>
  import('./pages/ExplorePage').then((m) => ({ default: m.ExplorePage })),
);
const AddItemPage = lazy(() =>
  import('./pages/AddItemPage').then((m) => ({ default: m.AddItemPage })),
);
const ItemDetailPage = lazy(() =>
  import('./pages/ItemDetailPage').then((m) => ({ default: m.ItemDetailPage })),
);
const RequestsPage = lazy(() =>
  import('./pages/RequestsPage').then((m) => ({ default: m.RequestsPage })),
);
const PostRequestPage = lazy(() =>
  import('./pages/PostRequestPage').then((m) => ({ default: m.PostRequestPage })),
);
const RequestDetailPage = lazy(() =>
  import('./pages/RequestDetailPage').then((m) => ({ default: m.RequestDetailPage })),
);
const MyRequestsPage = lazy(() =>
  import('./pages/MyRequestsPage').then((m) => ({ default: m.MyRequestsPage })),
);
const LoanDetailPage = lazy(() =>
  import('./pages/LoanDetailPage').then((m) => ({ default: m.LoanDetailPage })),
);
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })),
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
);
const LeaderboardPage = lazy(() =>
  import('./pages/LeaderboardPage').then((m) => ({ default: m.LeaderboardPage })),
);
const ChatPage = lazy(() =>
  import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })),
);
const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })),
);
const PrivacyPage = lazy(() =>
  import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage })),
);
const TermsPage = lazy(() =>
  import('./pages/TermsPage').then((m) => ({ default: m.TermsPage })),
);
const DevelopersPage = lazy(() =>
  import('./pages/DevelopersPage').then((m) => ({ default: m.DevelopersPage })),
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-pu-surface text-pu-navy">
      <div className="flex flex-col items-center gap-3">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-pu-navy border-t-pu-gold" />
        <p className="text-xs font-medium text-slate-600">Loading PU Padosi...</p>
      </div>
    </div>
  );
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        <Route path="/" element={<SplashPage />} />
        <Route
          path="/login"
          element={
            <GuestOnlyRoute>
              <LoginPage />
            </GuestOnlyRoute>
          }
        />
        <Route
          path="/onboarding"
          element={
            <OnboardingRoute>
              <OnboardingPage />
            </OnboardingRoute>
          }
        />
        <Route
          path="/home"
          element={
            <VerifiedRoute>
              <HomePage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/explore"
          element={
            <VerifiedRoute>
              <ExplorePage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/add"
          element={
            <VerifiedRoute>
              <AddItemPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/item/:id"
          element={
            <VerifiedRoute>
              <ItemDetailPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/requests"
          element={
            <VerifiedRoute>
              <RequestsPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/requests/new"
          element={
            <VerifiedRoute>
              <PostRequestPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/requests/:id"
          element={
            <VerifiedRoute>
              <RequestDetailPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/loans"
          element={
            <VerifiedRoute>
              <MyRequestsPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/loans/:id"
          element={
            <VerifiedRoute>
              <LoanDetailPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/notifications"
          element={
            <VerifiedRoute>
              <NotificationsPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/chat"
          element={
            <VerifiedRoute>
              <ChatPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/chat/:loanId"
          element={
            <VerifiedRoute>
              <ChatPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/profile"
          element={
            <VerifiedRoute>
              <ProfilePage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/leaderboard"
          element={
            <VerifiedRoute>
              <LeaderboardPage />
            </VerifiedRoute>
          }
        />
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <AdminPage />
            </AdminRoute>
          }
        />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/developers" element={<DevelopersPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
