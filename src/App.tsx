/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Layout } from './components/Layout.tsx';
import { HomePage } from './components/HomePage.tsx';
import {
  EligibilityPage,
  ExamsPage,
  ExplorePage,
  OpportunityDetailPage,
  QualificationsPage,
  ResourcesPage,
  StatesPage,
} from './components/ExplorePages.tsx';
import {
  AuthPage,
  DashboardPage,
  NotificationsPage,
  ProfilePage,
  SavedPage,
  TrackerPage,
} from './components/UserPages.tsx';
import { AdminConsole } from './components/AdminConsole.tsx';
import { DownloadAppPage } from './components/DownloadAppPage.tsx';
import { StaticPages } from './components/StaticPages.tsx';
import { fetchOpportunityWithChanges } from './lib/dataService.ts';
import type { AppRoute, Opportunity } from './types/govcareer.ts';

function getInitialRoute(): AppRoute {
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/download-app') return 'download-app';
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab') as AppRoute | null;
  if (
    tab &&
    ['explore', 'qualifications', 'states', 'exams', 'eligibility', 'resources', 'notifications', 'saved', 'tracker', 'dashboard', 'admin', 'auth'].includes(tab)
  ) {
    return tab;
  }
  return 'home';
}

function GovCareerApp() {
  const { opportunities } = useAuth();
  const [route, setRoute] = useState<AppRoute>(getInitialRoute);
  const [routeParams, setRouteParams] = useState<Record<string, string>>({});
  const [selectedOpportunity, setSelectedOpportunity] = useState<Opportunity | null>(null);

  useEffect(() => {
    const onPopState = () => {
      setRoute(getInitialRoute());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Handle deep-links from mobile push notifications or shared URLs (/?opportunity=<id>)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oppId = params.get('opportunity');
    if (!oppId) return;
    const match = opportunities.find((o) => o.id === oppId);
    if (match) {
      setSelectedOpportunity(match);
      setRoute('opportunity');
      return;
    }
    fetchOpportunityWithChanges(oppId)
      .then((res) => {
        if (res.opportunity) {
          setSelectedOpportunity(res.opportunity);
          setRoute('opportunity');
        }
      })
      .catch(() => undefined);
  }, [opportunities]);

  const navigate = (nextRoute: AppRoute, params?: Record<string, string>) => {
    setRoute(nextRoute);
    setRouteParams(params ?? {});
    const targetPath = nextRoute === 'download-app' ? '/download-app' : '/';
    if (window.location.pathname !== targetPath || window.location.search) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openOpportunity = (opp: Opportunity) => {
    setSelectedOpportunity(opp);
    setRoute('opportunity');
    window.history.pushState({}, '', `/?opportunity=${encodeURIComponent(opp.id)}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderPage = () => {
    switch (route) {
      case 'home':
        return <HomePage onNavigate={navigate} onSelectOpportunity={openOpportunity} />;
      case 'explore':
        return (
          <ExplorePage
            key={JSON.stringify(routeParams)}
            initialFilters={routeParams}
            onNavigate={navigate}
            onSelectOpportunity={openOpportunity}
          />
        );
      case 'opportunity':
        return selectedOpportunity ? (
          <OpportunityDetailPage
            opportunity={selectedOpportunity}
            onBack={() => navigate('explore')}
            onNavigate={navigate}
          />
        ) : (
          <ExplorePage onNavigate={navigate} onSelectOpportunity={openOpportunity} />
        );
      case 'qualifications':
        return <QualificationsPage onNavigate={navigate} />;
      case 'states':
        return <StatesPage onNavigate={navigate} />;
      case 'exams':
        return <ExamsPage />;
      case 'eligibility':
        return <EligibilityPage onNavigate={navigate} />;
      case 'resources':
        return <ResourcesPage />;
      case 'download-app':
        return <DownloadAppPage onNavigate={navigate} />;
      case 'auth':
        return <AuthPage onNavigate={navigate} />;
      case 'dashboard':
        return <DashboardPage onNavigate={navigate} onSelectOpportunity={openOpportunity} />;
      case 'profile':
        return <ProfilePage onNavigate={navigate} />;
      case 'saved':
        return <SavedPage onNavigate={navigate} onSelectOpportunity={openOpportunity} />;
      case 'tracker':
        return <TrackerPage onNavigate={navigate} onSelectOpportunity={openOpportunity} />;
      case 'notifications':
        return <NotificationsPage onNavigate={navigate} />;
      case 'admin':
        return <AdminConsole onNavigate={navigate} />;
      case 'about':
      case 'contact':
      case 'privacy':
      case 'terms':
        return <StaticPages page={route} onNavigate={navigate} />;
      default:
        return <HomePage onNavigate={navigate} onSelectOpportunity={openOpportunity} />;
    }
  };

  return (
    <Layout route={route} onNavigate={navigate}>
      {renderPage()}
    </Layout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <GovCareerApp />
      </AuthProvider>
    </ErrorBoundary>
  );
}
