import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './context/AuthContext.tsx';
import { PublicHeader } from './components/PublicHeader.tsx';
import { WorkspaceLayout } from './components/WorkspaceLayout.tsx';
import type { AppRoute } from './components/WorkspaceLayout.tsx';
import { AdminDashboardPage } from './pages/AdminDashboardPage.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { CitizenDashboardPage } from './pages/CitizenDashboardPage.tsx';
import { FieldOfficerDashboardPage } from './pages/FieldOfficerDashboardPage.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import { PublicMapPage } from './pages/PublicMapPage.tsx';
import { ReportComplaintPage } from './pages/ReportComplaintPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { TrackComplaintPage } from './pages/TrackComplaintPage.tsx';

const VALID_ROUTES = new Set<AppRoute>([
  'landing',
  'auth',
  'dashboard',
  'report',
  'map',
  'track',
  'admin',
  'field',
  'analytics',
  'notifications',
  'settings',
]);

function parseHash(): { route: AppRoute; param?: string } {
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  if (!raw) return { route: 'landing' };
  const [head, ...rest] = raw.split('/');
  const route = VALID_ROUTES.has(head as AppRoute) ? (head as AppRoute) : 'landing';
  const param = rest.length > 0 ? decodeURIComponent(rest.join('/')) : undefined;
  return { route, param };
}

export default function App() {
  const { user, ready } = useAuth();
  const [locationState, setLocationState] = useState<{ route: AppRoute; param?: string }>(() =>
    parseHash(),
  );
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((current) => (current === message ? null : current));
    }, 4200);
  }, []);

  const navigate = useCallback((route: AppRoute, param?: string) => {
    const nextHash =
      route === 'landing'
        ? '#/'
        : param
          ? `#/${route}/${encodeURIComponent(param)}`
          : `#/${route}`;
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
    setLocationState({ route, param });
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  useEffect(() => {
    const onHashChange = () => setLocationState(parseHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F8FB] text-sm text-[#475569]">
        Loading CivicPulse AI...
      </div>
    );
  }

  const { route, param } = locationState;

  // Protected routes redirect cleanly inside SPA state (preserving in-memory token model).
  const protectedRoutes = new Set<AppRoute>([
    'dashboard',
    'report',
    'admin',
    'field',
    'notifications',
    'settings',
  ]);
  const effectiveRoute: AppRoute = !user && protectedRoutes.has(route) ? 'auth' : route;

  const toastEl = toast ? (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 max-w-sm bg-[#0B192C] text-white text-xs font-medium px-4 py-3 rounded-md shadow-lg border border-[#1B365D]"
    >
      {toast}
    </div>
  ) : null;

  if (effectiveRoute === 'landing') {
    return (
      <>
        <LandingPage onNavigate={navigate} />
        {toastEl}
      </>
    );
  }

  if (effectiveRoute === 'auth') {
    return (
      <>
        <AuthPage onNavigate={navigate} />
        {toastEl}
      </>
    );
  }

  // Shared public/authenticated pages: wrap in PublicHeader when signed out, WorkspaceLayout when signed in.
  if (!user) {
    return (
      <div className="min-h-screen bg-[#F6F8FB] flex flex-col">
        <PublicHeader currentRoute={effectiveRoute} onNavigate={navigate} />
        <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 sm:px-6 py-8">
          {effectiveRoute === 'map' && <PublicMapPage onNavigate={navigate} />}
          {effectiveRoute === 'track' && (
            <TrackComplaintPage initialRefCode={param} onNavigate={navigate} onNotify={notify} />
          )}
          {effectiveRoute === 'analytics' && <AnalyticsPage onNotify={notify} />}
        </main>
        {toastEl}
      </div>
    );
  }

  // Role guards for authenticated users.
  let breadcrumb = 'Workspace';
  let primaryAction: { label: string; onClick: () => void } | undefined;
  let content = null;

  if (effectiveRoute === 'admin') {
    if (user.role !== 'admin') {
      breadcrumb = 'Access restricted';
      content = (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-8 max-w-lg">
          <h1 className="text-lg font-bold text-[#0B192C]">Administrator access required</h1>
          <p className="mt-2 text-sm text-[#475569]">
            Your account does not have administrator permissions to view this console.
          </p>
          <button
            type="button"
            onClick={() => navigate(user.role === 'field_officer' ? 'field' : 'dashboard')}
            className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md"
          >
            Return to your dashboard
          </button>
        </div>
      );
    } else {
      breadcrumb = 'CivicPulse AI / Admin Console';
      primaryAction = { label: 'Log Report', onClick: () => navigate('report') };
      content = <AdminDashboardPage onNavigate={navigate} onNotify={notify} />;
    }
  } else if (effectiveRoute === 'field') {
    if (user.role !== 'field_officer' && user.role !== 'admin') {
      breadcrumb = 'Access restricted';
      content = (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-8 max-w-lg">
          <h1 className="text-lg font-bold text-[#0B192C]">Field officer access required</h1>
          <p className="mt-2 text-sm text-[#475569]">
            Only assigned field officers and administrators can open the dispatch queue.
          </p>
          <button
            type="button"
            onClick={() => navigate('dashboard')}
            className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md"
          >
            Return to dashboard
          </button>
        </div>
      );
    } else {
      breadcrumb = 'CivicPulse AI / Assigned Work';
      content = <FieldOfficerDashboardPage onNavigate={navigate} onNotify={notify} />;
    }
  } else if (effectiveRoute === 'dashboard') {
    breadcrumb = 'CivicPulse AI / Citizen Dashboard';
    primaryAction = { label: 'Report Issue', onClick: () => navigate('report') };
    content = <CitizenDashboardPage onNavigate={navigate} />;
  } else if (effectiveRoute === 'report') {
    breadcrumb = 'CivicPulse AI / Report Issue';
    content = <ReportComplaintPage onNavigate={navigate} onNotify={notify} />;
  } else if (effectiveRoute === 'map') {
    breadcrumb = 'CivicPulse AI / Issue Map';
    primaryAction =
      user.role !== 'field_officer'
        ? { label: 'Report Issue', onClick: () => navigate('report') }
        : undefined;
    content = <PublicMapPage onNavigate={navigate} />;
  } else if (effectiveRoute === 'track') {
    breadcrumb = param ? `CivicPulse AI / Track / ${param}` : 'CivicPulse AI / Track Report';
    content = <TrackComplaintPage initialRefCode={param} onNavigate={navigate} onNotify={notify} />;
  } else if (effectiveRoute === 'analytics') {
    breadcrumb = 'CivicPulse AI / Analytics & Reporting';
    content = <AnalyticsPage onNotify={notify} />;
  } else if (effectiveRoute === 'notifications') {
    breadcrumb = 'CivicPulse AI / Notifications';
    content = <NotificationsPage onNavigate={navigate} />;
  } else if (effectiveRoute === 'settings') {
    breadcrumb = 'CivicPulse AI / Profile & Settings';
    content = <SettingsPage onNotify={notify} />;
  }

  return (
    <>
      <WorkspaceLayout
        currentRoute={effectiveRoute}
        breadcrumb={breadcrumb}
        onNavigate={navigate}
        primaryAction={primaryAction}
      >
        {content}
      </WorkspaceLayout>
      {toastEl}
    </>
  );
}
