import React, { useEffect, useState } from 'react';
import {
  Camera,
  Car,
  Compass,
  Home,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Radar,
  Settings,
  Wrench,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { BulleFlottante } from './components/BulleFlottante';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OnboardingModal } from './components/OnboardingModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { UnlockModal } from './components/UnlockModal';
import { AuthProvider, useAuth } from './hooks/useAuth';
import {
  AutoOcrBubbleProvider,
  useAutoOcrBubble,
} from './hooks/useAutoOcrBubble';
import { DriverSettingsProvider, useDriverSettings } from './hooks/useDriverSettings';
import { EntitlementsProvider, useEntitlements } from './hooks/useEntitlements';
import { AnalysePage } from './pages/AnalysePage';
import { CoursesPage } from './pages/CoursesPage';
import { EntretienPage } from './pages/EntretienPage';
import { FinancesPage } from './pages/FinancesPage';
import { GpsPage, GpsSubTab } from './pages/GpsPage';
import { HomePage } from './pages/HomePage';
import { SettingsPage } from './pages/SettingsPage';
import { AppTab } from './types/vtc';

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Accueil', icon: Home },
  { id: 'analyse', label: 'Analyse', icon: Camera },
  { id: 'courses', label: 'Courses', icon: Car },
  { id: 'finances', label: 'Finances', icon: LayoutDashboard },
  { id: 'entretien', label: 'Entretien', icon: Wrench },
  { id: 'gps', label: 'GPS & Radar', icon: Compass },
  { id: 'settings', label: 'Réglages', icon: Settings },
];

const MOBILE_TABS: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Accueil', icon: Home },
  { id: 'analyse', label: 'Analyse', icon: Camera },
  { id: 'courses', label: 'Courses', icon: Car },
  { id: 'finances', label: 'Finances', icon: LayoutDashboard },
  { id: 'settings', label: 'Réglages', icon: Settings },
];

const AppShell: React.FC = () => {
  const { user, loading, signOut } = useAuth();
  const {
    isNativeBubbleSupported,
    isScreenScanning,
    isScreenScanSupported,
    startScreenScan,
    stopScreenScan,
    openQuickFileScan,
    pendingOffers,
    showOfferInBubble,
  } = useAutoOcrBubble();
  const { settings, updateSettings } = useDriverSettings();
  const { isFeatureUnlocked, openPaywall } = useEntitlements();
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [gpsSubTab, setGpsSubTab] = useState<GpsSubTab>('gps');
  const [gpsSubTabKey, setGpsSubTabKey] = useState(0);
  const [logoError, setLogoError] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);

  useEffect(() => {
    if (!user?.id) {
      setShowOnboarding(false);
      return;
    }
    if (settings.onboardingCompletedAtIso) {
      setShowOnboarding(false);
      return;
    }
    try {
      const doneLocally = localStorage.getItem(`vtc_pilot_onboarding_done_v1_${user.id}`);
      if (!doneLocally) {
        setShowOnboarding(true);
      }
    } catch {
      setShowOnboarding(true);
    }
  }, [user?.id, settings.onboardingCompletedAtIso]);

  const handleCompleteOnboarding = (targetTab?: AppTab) => {
    const nowIso = new Date().toISOString();
    if (user?.id) {
      try {
        localStorage.setItem(`vtc_pilot_onboarding_done_v1_${user.id}`, nowIso);
      } catch {
        // Ignore storage errors
      }
    }
    updateSettings({ onboardingCompletedAtIso: nowIso });
    setShowOnboarding(false);
    if (targetTab) {
      setActiveTab(targetTab);
    }
  };

  const handleNavigate = (tab: AppTab, nextGpsSubTab?: GpsSubTab) => {
    if (tab === 'gps' && nextGpsSubTab) {
      setGpsSubTab(nextGpsSubTab);
      setGpsSubTabKey((k) => k + 1);
    }
    setActiveTab(tab);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-[#0B1324] text-slate-600 dark:text-slate-300">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-500" />
        <p className="mt-3 text-sm font-medium">Chargement de VTC-Profit Live...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen />
        <OfflineIndicator />
      </>
    );
  }

  const ocrUnlocked = isFeatureUnlocked('ocr_bulle');

  const handleToggleAutoScan = () => {
    if (!ocrUnlocked) {
      openPaywall('ocr_bulle');
      return;
    }
    if (isScreenScanning) {
      stopScreenScan();
    } else if (isScreenScanSupported) {
      void startScreenScan();
    } else {
      openQuickFileScan();
    }
  };

  const renderPage = () => {
    switch (activeTab) {
      case 'home':
        return <HomePage onNavigate={handleNavigate} />;
      case 'analyse':
        return <AnalysePage />;
      case 'courses':
        return <CoursesPage />;
      case 'finances':
        return <FinancesPage onNavigate={handleNavigate} />;
      case 'entretien':
        return <EntretienPage onNavigate={handleNavigate} />;
      case 'gps':
        return <GpsPage initialSubTab={gpsSubTab} subTabRequestKey={gpsSubTabKey} />;
      case 'settings':
      case 'guides':
      case 'abonnements':
        return <SettingsPage onReplayOnboarding={() => setShowOnboarding(true)} />;
      default:
        return <HomePage onNavigate={handleNavigate} />;
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B1324] text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0F182D] p-5 justify-between">
        <div>
          <div className="flex items-center gap-3 px-2">
            {!logoError ? (
              <img
                src="/assets/aistudio/Logo_futuriste_automobile_VTC-PROFIT_dcd57f81.png"
                alt="Logo VTC-Profit Live"
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="h-10 w-10 rounded-xl object-cover shrink-0"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white font-display font-bold shrink-0">
                VP
              </div>
            )}
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              VTC-Profit Live
            </span>
          </div>

          <nav className="mt-8 space-y-1.5" aria-label="Navigation principale">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-4.5 w-4.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800/80 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={handleToggleAutoScan}
            className={`w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              isScreenScanning
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-600 dark:text-cyan-400'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {ocrUnlocked ? (
              <Radar className="h-4 w-4 shrink-0" />
            ) : (
              <Lock className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
            <span>
              {isScreenScanning
                ? isNativeBubbleSupported
                  ? 'Bulle flottante active'
                  : 'Veille écran active'
                : isScreenScanSupported
                  ? isNativeBubbleSupported
                    ? 'Activer la bulle'
                    : 'Activer veille OCR'
                  : 'Scanner une capture'}
            </span>
          </button>

          {pendingOffers.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const first = pendingOffers[0];
                if (!first) return;
                if (!ocrUnlocked) {
                  openPaywall('ocr_bulle');
                  return;
                }
                showOfferInBubble(first);
              }}
              className="w-full min-h-[40px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600/15 border border-emerald-500/40 px-3 py-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600/20"
            >
              <span>
                {pendingOffers.length} course{pendingOffers.length > 1 ? 's' : ''} en attente
              </span>
            </button>
          )}

          <PWAInstallButton />

          <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 px-3 py-2">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Connecté
              </p>
              <p className="truncate text-[11px] font-medium text-slate-700 dark:text-slate-200">
                {user.email || 'Chauffeur'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              title="Se déconnecter"
              aria-label="Se déconnecter"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 transition-colors"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top App Bar (compact 52px) */}
      <header className="lg:hidden sticky top-0 z-30 h-[52px] flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-[#0F182D]/90 backdrop-blur-md px-4 pt-safe">
        <div className="flex items-center gap-2.5 min-w-0">
          {!logoError ? (
            <img
              src="/assets/aistudio/Logo_futuriste_automobile_VTC-PROFIT_dcd57f81.png"
              alt="VTC-Profit Live"
              referrerPolicy="no-referrer"
              onError={() => setLogoError(true)}
              className="h-7 w-7 rounded-lg object-cover shrink-0"
            />
          ) : null}
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white truncate">
            VTC-Profit Live
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleAutoScan}
            aria-label={isScreenScanning ? 'Arrêter la veille OCR' : 'Activer la veille OCR'}
            className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
              isScreenScanning
                ? 'bg-cyan-500/15 text-cyan-500'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {ocrUnlocked ? (
              <Radar className="h-4.5 w-4.5" />
            ) : (
              <Lock className="h-4 w-4 text-amber-500" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('entretien')}
            aria-label="Ouvrir l'entretien véhicule"
            className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
              activeTab === 'entretien'
                ? 'bg-emerald-500/15 text-emerald-500'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Wrench className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('gps')}
            aria-label="Ouvrir le GPS"
            className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
              activeTab === 'gps'
                ? 'bg-cyan-500/15 text-cyan-500'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Compass className="h-4.5 w-4.5" />
          </button>
          <PWAInstallButton compact />
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 lg:pl-64 pb-24 lg:pb-10">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">{renderPage()}</div>
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Navigation mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-[#0F182D]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors ${
                  isActive
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[10px] font-medium tracking-tight">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <BulleFlottante />
      <UnlockModal />
      {showOnboarding && <OnboardingModal onComplete={handleCompleteOnboarding} />}
      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <DriverSettingsProvider>
        <EntitlementsProvider>
          <AutoOcrBubbleProvider>
            <AppShell />
          </AutoOcrBubbleProvider>
        </EntitlementsProvider>
      </DriverSettingsProvider>
    </AuthProvider>
  );
}
