import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Briefcase,
  CheckCircle2,
  Download,
  Home,
  LayoutDashboard,
  Menu,
  Shield,
  Smartphone,
  X,
} from 'lucide-react';
import type { AppRoute } from '../types/govcareer.ts';
import { useAuth } from '../context/AuthContext.tsx';

interface LayoutProps {
  route: AppRoute;
  onNavigate: (route: AppRoute, params?: Record<string, string>) => void;
  children: React.ReactNode;
}

const NAV_LINKS: { route: AppRoute; label: string }[] = [
  { route: 'explore', label: 'Explore' },
  { route: 'qualifications', label: 'Qualifications' },
  { route: 'exams', label: 'Exams' },
  { route: 'eligibility', label: 'Eligibility' },
  { route: 'resources', label: 'Resources' },
];

export const Layout: React.FC<LayoutProps> = ({ route, onNavigate, children }) => {
  const { user, isStaff, unreadCount, liveSyncActive, liveToast, dismissToast } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const navigate = (target: AppRoute) => {
    setMobileMenuOpen(false);
    onNavigate(target);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 overflow-x-clip">
      {/* Top Bar Contract: clean 3-zone layout with balanced spacing */}
      <header
        className={`sticky top-0 z-40 transition-all duration-200 border-b ${
          scrolled
            ? 'bg-white/95 backdrop-blur-md border-slate-200/90 shadow-[0_1px_14px_rgba(15,23,42,0.05)]'
            : 'bg-white border-slate-200/80'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 lg:gap-6">
          {/* Zone 1: Single-line Brand Wordmark + Live Sync status */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('home')}
              className="font-display text-[19px] font-bold tracking-[-0.03em] text-slate-950 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-700 rounded"
            >
              GovCareer
            </button>
            <span
              title={liveSyncActive ? 'Live database sync active — expired jobs auto-removed' : 'Connecting to live database'}
              className={`hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                liveSyncActive
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-500 border-slate-200'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${liveSyncActive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
              {liveSyncActive ? 'Live' : 'Syncing'}
            </span>
          </div>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav
            aria-label="Primary"
            className="hidden lg:flex items-center gap-6 xl:gap-8 text-[14px] font-medium text-slate-600"
          >
            {NAV_LINKS.map((link) => {
              const active = route === link.route || (link.route === 'explore' && route === 'opportunity');
              return (
                <button
                  key={link.route}
                  type="button"
                  onClick={() => navigate(link.route)}
                  className={`whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors duration-150 cursor-pointer ${
                    active
                      ? 'text-slate-950 border-indigo-800'
                      : 'border-transparent hover:text-slate-950 hover:border-slate-300'
                  }`}
                >
                  {link.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Premium 'Get the App' CTA + primary account action + mobile toggle */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('download-app')}
              aria-current={route === 'download-app' ? 'page' : undefined}
              className={`group relative inline-flex items-center justify-center gap-1.5 sm:gap-2 h-9 sm:h-10 px-3 sm:px-4 text-[12px] sm:text-[13px] font-semibold rounded-lg border transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-700 ${
                route === 'download-app'
                  ? 'bg-indigo-950 text-white border-indigo-950 shadow-[0_6px_18px_rgba(30,27,75,0.22)]'
                  : 'bg-gradient-to-b from-white to-slate-50 text-slate-950 border-slate-300/90 hover:border-indigo-700/70 hover:bg-indigo-50/40 hover:text-indigo-950 hover:shadow-[0_6px_18px_rgba(55,48,163,0.14)] shadow-[0_1px_2px_rgba(15,23,42,0.05)]'
              }`}
            >
              <span
                className={`inline-flex items-center justify-center w-5 h-5 rounded-md transition-colors duration-200 ${
                  route === 'download-app'
                    ? 'bg-white/15 text-sky-300'
                    : 'bg-indigo-950/90 text-white group-hover:bg-indigo-800'
                }`}
              >
                <Smartphone className="w-3 h-3" />
              </span>
              <span className="hidden sm:inline">Get the App</span>
              <span className="sm:hidden">Get App</span>
              <Download
                className={`w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-y-0.5 ${
                  route === 'download-app' ? 'text-sky-300' : 'text-indigo-800'
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => navigate(user ? 'dashboard' : 'auth')}
              className="hidden sm:inline-flex items-center justify-center gap-2 h-10 px-4 xl:px-5 text-[13px] font-semibold bg-slate-950 text-white rounded-lg hover:bg-indigo-900 active:scale-[0.98] transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-700"
            >
              {user && user.photoURL && (
                <img
                  src={user.photoURL}
                  alt={user.fullName || 'User'}
                  referrerPolicy="no-referrer"
                  className="w-5 h-5 rounded-full object-cover border border-white/30"
                />
              )}
              {user ? (unreadCount > 0 ? `Dashboard (${unreadCount})` : 'Dashboard') : 'Sign In'}
            </button>
            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile & Tablet Slide-Down Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-1 max-h-[80vh] overflow-y-auto">
            {/* Prominent mobile Android App callout */}
            <button
              type="button"
              onClick={() => navigate('download-app')}
              className="w-full mb-3 p-3.5 rounded-xl bg-gradient-to-r from-[#090f1d] via-slate-900 to-indigo-950 text-white flex items-center justify-between gap-3 text-left shadow-sm active:scale-[0.99] transition-transform cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-lg bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4 text-sky-300" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">Get the Android App</div>
                  <div className="text-[11px] text-slate-300 truncate">Official signed APK · Verified download</div>
                </div>
              </div>
              <Download className="w-4 h-4 text-sky-300 shrink-0" />
            </button>

            <div className="text-[11px] font-medium text-slate-400 px-3 pb-1">Discovery</div>
            {NAV_LINKS.map((link) => (
              <button
                key={link.route}
                type="button"
                onClick={() => navigate(link.route)}
                className={`w-full text-left px-3 min-h-[44px] flex items-center rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                  route === link.route
                    ? 'bg-indigo-50 text-indigo-950'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {link.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => navigate('states')}
              className={`w-full text-left px-3 min-h-[44px] flex items-center rounded-lg text-sm font-medium cursor-pointer ${
                route === 'states' ? 'bg-indigo-50 text-indigo-950' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              States & UTs
            </button>
            {user && (
              <>
                <div className="text-[11px] font-medium text-slate-400 px-3 pt-3 pb-1">My Workspace</div>
                <button
                  type="button"
                  onClick={() => navigate('profile')}
                  className="w-full text-left px-3 min-h-[44px] flex items-center rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Career Profile
                </button>
                <button
                  type="button"
                  onClick={() => navigate('tracker')}
                  className="w-full text-left px-3 min-h-[44px] flex items-center rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Application Tracker
                </button>
                <button
                  type="button"
                  onClick={() => navigate('notifications')}
                  className="w-full text-left px-3 min-h-[44px] flex items-center justify-between rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <span>Notifications</span>
                  {unreadCount > 0 && <span className="font-mono text-xs text-indigo-800">{unreadCount}</span>}
                </button>
              </>
            )}
            {isStaff && (
              <button
                type="button"
                onClick={() => navigate('admin')}
                className="w-full text-left px-3 min-h-[44px] rounded-lg text-sm font-semibold text-indigo-900 bg-indigo-50/70 hover:bg-indigo-50 flex items-center gap-2 mt-2 cursor-pointer"
              >
                <Shield className="w-4 h-4" />
                Admin Console
              </button>
            )}
            <div className="pt-3 border-t border-slate-100 mt-3">
              <button
                type="button"
                onClick={() => navigate(user ? 'dashboard' : 'auth')}
                className="w-full min-h-[44px] py-2.5 px-4 text-sm font-semibold bg-slate-950 text-white rounded-lg hover:bg-indigo-900 cursor-pointer"
              >
                {user ? 'Go to Dashboard' : 'Sign In / Register'}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 pb-20 lg:pb-0">{children}</main>

      {/* International Authoritative Footer */}
      <footer className="bg-[#090f1d] text-slate-300 border-t border-slate-800/80 pb-16 lg:pb-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 lg:py-16">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-10 pb-12 border-b border-slate-800/80">
            <div className="lg:col-span-5 space-y-4">
              <div className="font-display text-xl font-bold text-white tracking-[-0.03em]">GovCareer</div>
              <p className="text-sm text-slate-400 max-w-md leading-relaxed">
                Every Opportunity. Every Career. One Platform. Helping Indian students, graduates, and professionals discover genuine career paths with verified official application links.
              </p>
              <p className="text-xs text-slate-400 leading-relaxed max-w-md pt-2 border-t border-slate-800/70">
                Disclaimer: GovCareer is an independent career information platform, not an official government website or recruitment authority. Always confirm final terms on the official recruiting website.
              </p>
            </div>

            <div className="lg:col-span-2 lg:col-start-7">
              <h3 className="text-xs font-semibold text-white mb-4">Discovery</h3>
              <ul className="space-y-2.5 text-sm text-slate-400">
                <li>
                  <button type="button" onClick={() => navigate('explore')} className="hover:text-white transition-colors cursor-pointer">
                    Explore Opportunities
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('qualifications')} className="hover:text-white transition-colors cursor-pointer">
                    By Qualification
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('states')} className="hover:text-white transition-colors cursor-pointer">
                    States & UTs
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('exams')} className="hover:text-white transition-colors cursor-pointer">
                    Exam Calendar
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('eligibility')} className="hover:text-white transition-colors cursor-pointer">
                    Eligibility Checker
                  </button>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-2">
              <h3 className="text-xs font-semibold text-white mb-4">Platform</h3>
              <ul className="space-y-2.5 text-sm text-slate-400">
                <li>
                  <button type="button" onClick={() => navigate('about')} className="hover:text-white transition-colors cursor-pointer">
                    About GovCareer
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('resources')} className="hover:text-white transition-colors cursor-pointer">
                    Preparation Resources
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('download-app')} className="text-sky-400 hover:text-sky-300 transition-colors cursor-pointer">
                    Download Android App
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('contact')} className="hover:text-white transition-colors cursor-pointer">
                    Contact
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('privacy')} className="hover:text-white transition-colors cursor-pointer">
                    Privacy Policy
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('terms')} className="hover:text-white transition-colors cursor-pointer">
                    Terms & Conditions
                  </button>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-2">
              <h3 className="text-xs font-semibold text-white mb-4">Account</h3>
              <ul className="space-y-2.5 text-sm text-slate-400">
                <li>
                  <button type="button" onClick={() => navigate(user ? 'dashboard' : 'auth')} className="hover:text-white transition-colors cursor-pointer">
                    {user ? 'User Dashboard' : 'Sign In'}
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('saved')} className="hover:text-white transition-colors cursor-pointer">
                    Saved Jobs
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => navigate('tracker')} className="hover:text-white transition-colors cursor-pointer">
                    Application Tracker
                  </button>
                </li>
                {isStaff && (
                  <li>
                    <button type="button" onClick={() => navigate('admin')} className="text-sky-400 hover:text-sky-300 transition-colors cursor-pointer">
                      Admin Console
                    </button>
                  </li>
                )}
              </ul>
            </div>
          </div>

          <div className="pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-400">
            <span>© {new Date().getFullYear()} GovCareer India. Free for job seekers and learners.</span>
            <span>Applications always open on the official recruiting portal.</span>
          </div>
        </div>
      </footer>

      {/* Live toast for real-time job alerts & auto-expiry removals */}
      {liveToast && (
        <div className="fixed bottom-16 lg:bottom-6 right-4 z-50 max-w-sm bg-slate-950 text-white rounded-xl shadow-2xl border border-slate-800 p-4 flex items-start gap-3">
          <span className="w-2 h-2 rounded-full bg-emerald-400 mt-1.5 shrink-0 animate-pulse" />
          <div className="text-xs leading-relaxed flex-1">{liveToast}</div>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mobile Bottom Navigation (56px height, clean touch targets) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5"
      >
        {[
          { route: 'home' as AppRoute, label: 'Home', icon: Home },
          { route: 'explore' as AppRoute, label: 'Explore', icon: Briefcase },
          { route: 'eligibility' as AppRoute, label: 'Check', icon: CheckCircle2 },
          { route: 'saved' as AppRoute, label: 'Saved', icon: Bookmark },
          { route: (user ? 'dashboard' : 'auth') as AppRoute, label: user ? 'Account' : 'Sign In', icon: LayoutDashboard },
        ].map((item) => {
          const Icon = item.icon;
          const active = route === item.route;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => navigate(item.route)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
                active ? 'text-indigo-800' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="w-[18px] h-[18px]" />
              <span className="truncate max-w-full px-1">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
