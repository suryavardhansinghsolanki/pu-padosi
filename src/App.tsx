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
import { LoginPage } from './pages/LoginPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { HomePage } from './pages/HomePage';
import { ExplorePage } from './pages/ExplorePage';
import { AddItemPage } from './pages/AddItemPage';
import { ItemDetailPage } from './pages/ItemDetailPage';
import { RequestsPage } from './pages/RequestsPage';
import { PostRequestPage } from './pages/PostRequestPage';
import { RequestDetailPage } from './pages/RequestDetailPage';
import { MyRequestsPage } from './pages/MyRequestsPage';
import { LoanDetailPage } from './pages/LoanDetailPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { LeaderboardPage } from './pages/LeaderboardPage';
import { ChatPage } from './pages/ChatPage';
import { AdminPage } from './pages/AdminPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { TermsPage } from './pages/TermsPage';
import { DevelopersPage } from './pages/DevelopersPage';

export function AppRoutes() {
  return (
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
