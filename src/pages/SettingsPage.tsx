import React, { useState } from 'react';
import {
  BookOpen,
  Check,
  Crown,
  ExternalLink,
  FileText,
  Gauge,
  Info,
  Lock,
  LogOut,
  Minus,
  Moon,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { CityAutocompleteInput } from '../components/CityAutocompleteInput';
import { UnlockCountdownBadge } from '../components/FeatureLockCard';
import { LegalModal } from '../components/LegalModal';
import { PageHeroBanner } from '../components/PageHeroBanner';
import { useAuth } from '../hooks/useAuth';
import { getUrssafRatePct, useDriverSettings } from '../hooks/useDriverSettings';
import {
  ALL_UNLOCK_FEATURES,
  FEATURE_META,
  useEntitlements,
} from '../hooks/useEntitlements';
import { formatNumber } from '../lib/format';
import { PaidPlanTier, PLAN_PRICING, SUBSCRIPTION_TERMS_TEXT } from '../lib/plans';
import { FiscalStatus } from '../types/vtc';

const GUIDES = [
  {
    title: 'Bien démarrer avec VTC-Profit Live',
    body: 'Configurez vos commissions plateformes, votre consommation carburant et vos seuils de rentabilité avant votre première session.',
  },
  {
    title: 'Scanner et analyser une course (OCR)',
    body: 'Prenez une capture d’écran d’une offre Uber, Bolt ou Heetch depuis l’onglet Analyse. L’IA calcule le tarif €/km et €/h instantanément.',
  },
  {
    title: 'Courses privées & Finances',
    body: 'Ajoutez vos transferts privés sans commission, vos charges fixes et dépenses ponctuelles pour suivre votre marge nette réelle.',
  },
  {
    title: 'Installer l’application sur Android',
    body: 'Appuyez sur le bouton Installer en haut de l’application ou utilisez le menu Chrome « Ajouter à l’écran d’accueil ».',
  },
];

interface SettingsPageProps {
  onReplayOnboarding?: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ onReplayOnboarding }) => {
  const { user, profile, signOut, deleteAccount, refreshProfile } = useAuth();
  const { settings, updateSettings, resetSettings } = useDriverSettings();
  const {
    planTier,
    isPro,
    isPremium,
    isFeatureUnlocked,
    openPaywall,
  } = useEntitlements();
  const [savedNotice, setSavedNotice] = useState(false);
  const [showTvaInfo, setShowTvaInfo] = useState(false);
  const [legalSection, setLegalSection] = useState<'privacy' | 'terms' | 'deletion' | null>(null);
  const [billingNotice, setBillingNotice] = useState<string | null>(null);
  const [restoringPurchases, setRestoringPurchases] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const notifySaved = () => {
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleSubscribeTier = async (tier: PaidPlanTier) => {
    setBillingNotice(null);
    if (window.VtcPilotNative?.purchaseProSubscription) {
      try {
        const ok = await window.VtcPilotNative.purchaseProSubscription(tier);
        if (ok) {
          await refreshProfile();
          setBillingNotice(`Abonnement ${PLAN_PRICING[tier].label} activé sur votre compte.`);
        }
      } catch {
        setBillingNotice('Achat annulé ou indisponible sur Google Play.');
      }
      return;
    }
    setBillingNotice(
      `L’abonnement ${PLAN_PRICING[tier].label} (${PLAN_PRICING[tier].price}/mois) s’active directement depuis l’application Android (Google Play).`
    );
  };

  const handleRestorePurchases = async () => {
    setBillingNotice(null);
    if (!window.VtcPilotNative?.restorePurchases) {
      await refreshProfile();
      setBillingNotice(
        'Statut d’abonnement actualisé. Sur Android, vos achats Google Play sont restaurés automatiquement.'
      );
      return;
    }
    setRestoringPurchases(true);
    try {
      const ok = await window.VtcPilotNative.restorePurchases();
      await refreshProfile();
      setBillingNotice(
        ok
          ? 'Vos achats Google Play ont été restaurés.'
          : 'Aucun abonnement actif trouvé sur ce compte Google Play.'
      );
    } catch {
      setBillingNotice('Impossible de restaurer les achats pour le moment.');
    } finally {
      setRestoringPurchases(false);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteConfirmText.trim().toUpperCase() !== 'SUPPRIMER') {
      setDeleteError('Tapez exactement SUPPRIMER pour confirmer.');
      return;
    }
    setDeleteError(null);
    setDeletingAccount(true);
    try {
      await deleteAccount();
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : 'Impossible de supprimer le compte pour le moment. Réessayez.'
      );
      setDeletingAccount(false);
    }
  };

  const handleNumberChange = (key: keyof typeof settings, raw: string) => {
    const val = parseFloat(raw);
    updateSettings({ [key]: Number.isNaN(val) ? 0 : val });
    notifySaved();
  };

  return (
    <div className="space-y-6">
      <PageHeroBanner
        imageSrc="/assets/aistudio/Capture_d__cran_2026-11-27_235234_c298e88c.png"
        imageAlt="Paramètres, seuils et fiscalité VTC-Profit Live"
        title="Paramètres & Compte"
        subtitle={`${profile?.email || user?.email || ''} · Sauvegarde automatique locale`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {savedNotice && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 px-2.5 py-1 text-xs font-semibold text-emerald-300 backdrop-blur-md">
                <Check className="h-3.5 w-3.5" />
                Enregistré
              </span>
            )}
            <button
              type="button"
              onClick={() => updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-white/20 bg-slate-900/75 backdrop-blur-md px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-900/90 transition-colors"
            >
              {settings.theme === 'dark' ? (
                <>
                  <Sun className="h-4 w-4 text-amber-400" />
                  <span>Mode clair</span>
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4 text-cyan-300" />
                  <span>Mode sombre</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-rose-400/45 bg-rose-950/70 backdrop-blur-md px-3.5 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-900/80 transition-colors"
            >
              <LogOut className="h-4 w-4" />
              <span>Se déconnecter</span>
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Commissions & seuils */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Commissions plateformes (%)
          </h2>

          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Uber (%)', key: 'commissionUber' as const },
              { label: 'Bolt (%)', key: 'commissionBolt' as const },
              { label: 'Heetch (%)', key: 'commissionHeetch' as const },
              { label: 'Autre (%)', key: 'commissionAutre' as const },
            ].map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {field.label}
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  value={settings[field.key]}
                  onChange={(e) => handleNumberChange(field.key, e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                />
              </div>
            ))}
          </div>

          <h2 className="pt-2 font-display text-lg font-semibold text-slate-900 dark:text-white">
            Seuils de rentabilité
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Seuil Vert (€/km)
              </label>
              <input
                type="number"
                step="0.05"
                min="0"
                value={settings.seuilVert}
                onChange={(e) => handleNumberChange('seuilVert', e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Seuil Rouge (€/km)
              </label>
              <input
                type="number"
                step="0.05"
                min="0"
                value={settings.seuilRouge}
                onChange={(e) => handleNumberChange('seuilRouge', e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Objectif (€/h)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={settings.seuilRentabilite}
                onChange={(e) => handleNumberChange('seuilRentabilite', e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Objectif session (€)
              </label>
              <input
                type="number"
                step="5"
                min="0"
                value={settings.objectifSession}
                onChange={(e) => handleNumberChange('objectifSession', e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {typeof settings.coutKmMoyenActuel === 'number' && settings.coutKmMoyenActuel > 0 && (() => {
            const realCost = settings.coutKmMoyenActuel;
            const win = settings.coutKmFenetreMois || 6;
            const coversCost = settings.seuilRouge >= realCost;
            return (
              <div
                className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                  coversCost
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                }`}
              >
                <Gauge
                  className={`h-4 w-4 shrink-0 mt-0.5 ${
                    coversCost
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <div className="min-w-0 leading-snug">
                  <p className="font-semibold">
                    Coût de revient réel moyen :{' '}
                    <span className="font-mono-nums">{formatNumber(realCost, 2)} €/km</span>{' '}
                    <span className="font-normal opacity-80">({win} mois)</span>
                  </p>
                  <p className="mt-0.5 text-[11px] opacity-90">
                    {coversCost
                      ? `Votre Seuil Rouge (${formatNumber(settings.seuilRouge, 2)} €/km) couvre bien votre coût réel. Ajusté automatiquement dans Finances (PREMIUM).`
                      : `Votre Seuil Rouge (${formatNumber(settings.seuilRouge, 2)} €/km) est sous votre coût réel (${formatNumber(realCost, 2)} €/km). Pensez à le relever.`}
                  </p>
                </div>
              </div>
            );
          })()}

          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Alerte risque bouchons
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Compare le temps réel estimé au temps annoncé par la plateforme.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.alerteBouchonsActive !== false}
                onClick={() => {
                  updateSettings({ alerteBouchonsActive: settings.alerteBouchonsActive === false });
                  notifySaved();
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  settings.alerteBouchonsActive !== false
                    ? 'bg-emerald-500'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    settings.alerteBouchonsActive !== false ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {settings.alerteBouchonsActive !== false && (
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Seuil d’écart (%)
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-mono-nums text-slate-400">+</span>
                  <input
                    type="number"
                    step="1"
                    min="5"
                    max="100"
                    value={settings.seuilAlerteBouchonsPct ?? 15}
                    onChange={(e) => handleNumberChange('seuilAlerteBouchonsPct', e.target.value)}
                    className="w-20 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-2.5 text-center font-mono-nums text-sm text-slate-900 dark:text-white"
                  />
                  <span className="text-xs font-mono-nums text-slate-400">%</span>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Véhicule & Fiscalité */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Véhicule & Fiscalité
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Carburant (€/L)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={settings.prixCarburant}
                onChange={(e) => handleNumberChange('prixCarburant', e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Conso (L/100)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={settings.consommation}
                onChange={(e) => handleNumberChange('consommation', e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Statut fiscal
              </label>
              <select
                value={settings.statutFiscal}
                onChange={(e) => {
                  const nextStatut = e.target.value as FiscalStatus;
                  const nextRate = getUrssafRatePct(
                    nextStatut,
                    settings.acre,
                    settings.tauxCotisationSociete
                  );
                  const isSociete =
                    nextStatut === 'EURL (IS)' ||
                    nextStatut === 'EURL (IR)' ||
                    nextStatut === 'SASU (IS)' ||
                    nextStatut === 'SASU / EURL (IS)';
                  updateSettings({
                    statutFiscal: nextStatut,
                    tauxCotisationSociete: nextRate,
                    ...(isSociete ? { tvaApplicable: true } : {}),
                  });
                  notifySaved();
                }}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
              >
                <option value="Auto Entrepreneur">Auto Entrepreneur</option>
                <option value="Micro-entreprise">Micro-entreprise</option>
                <option value="EURL (IS)">EURL (IS)</option>
                <option value="EURL (IR)">EURL (IR)</option>
                <option value="SASU (IS)">SASU (IS)</option>
                <option value="Entreprise Individuelle">Entreprise Individuelle</option>
                <option value="Autre">Autre</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Cotisations URSSAF (%)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={settings.tauxCotisationSociete}
                onChange={(e) => handleNumberChange('tauxCotisationSociete', e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5">
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                ACRE (exonération partielle)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Réduit de moitié le taux de cotisations URSSAF estimé
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.acre}
              onClick={() => {
                const nextAcre = !settings.acre;
                const nextRate = getUrssafRatePct(
                  settings.statutFiscal,
                  nextAcre,
                  settings.tauxCotisationSociete
                );
                updateSettings({
                  acre: nextAcre,
                  tauxCotisationSociete: nextRate,
                });
                notifySaved();
              }}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                settings.acre ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  settings.acre ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    TVA applicable
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowTvaInfo((v) => !v)}
                    aria-label="Explication TVA applicable"
                    aria-expanded={showTvaInfo}
                    title="Activez cette option si votre entreprise collecte et reverse de la TVA (EURL, SASU, SARL... toujours activé). Micro-entreprises : activez uniquement si vous avez dépassé le seuil de franchise de 36 800 € (ou 39 100 € en seuil majoré). Si activée, l'application déduit automatiquement les 10 % de TVA collectée pour vos courses pour calculer votre chiffre d'affaires réel hors taxe."
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/15 transition-colors"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {settings.tvaApplicable
                    ? 'ON · TVA 10 % déduite dans Finances'
                    : 'OFF · Aucune TVA appliquée (franchise en base)'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.tvaApplicable}
                onClick={() => {
                  updateSettings({ tvaApplicable: !settings.tvaApplicable });
                  notifySaved();
                }}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                  settings.tvaApplicable ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    settings.tvaApplicable ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {showTvaInfo && (
              <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-[11px] leading-relaxed text-slate-700 dark:text-slate-200">
                Activez cette option si votre entreprise collecte et reverse de la TVA (EURL, SASU,
                SARL... toujours activé). Micro-entreprises : activez uniquement si vous avez
                dépassé le seuil de franchise de 36 800 € ou 39 100 € en seuil majoré. Si activée,
                l&apos;application déduit automatiquement les 10 % de TVA collectée pour vos courses
                pour calculer votre chiffre d&apos;affaires réel hors taxe.
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Ville de fin de service (GPS)
            </label>
            <CityAutocompleteInput
              value={settings.villeFinService}
              onChange={(val) => {
                updateSettings({ villeFinService: val });
                notifySaved();
              }}
              onSelectCity={(city) => {
                updateSettings({ villeFinService: city.name });
                notifySaved();
              }}
              placeholder="Tapez une ville (ex : M, ME, Melun, Paris)..."
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                resetSettings();
                notifySaved();
              }}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Réinitialiser</span>
            </button>

            <button
              type="button"
              onClick={signOut}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-600 dark:text-red-300 hover:bg-red-500/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Se déconnecter</span>
            </button>
          </div>
        </section>
      </div>

      {/* Abonnement PRO & PREMIUM & Guides */}
      <div className="space-y-6">
        <section className="group relative overflow-hidden rounded-2xl border border-amber-500/35 bg-[#081020] p-5 sm:p-6 text-white shadow-lg shadow-slate-950/20 space-y-5">
          <img
            src="/assets/aistudio/Capture_d__cran_2026-11-27_235250_3793c146.png"
            alt="Offres VTC-Profit Live PRO et PREMIUM"
            className="absolute inset-0 h-full w-full object-cover object-right transition-transform duration-700 group-hover:scale-[1.03]"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#070E1C]/96 via-[#070E1C]/92 to-[#070E1C]/72"
          />
          <div className="relative z-10 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div className="space-y-3 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-2 text-amber-400">
                    <Crown className="h-5 w-5" />
                    <h2 className="font-display text-lg sm:text-xl font-semibold text-white">
                      VTC-Profit Live · PRO &amp; PREMIUM
                    </h2>
                  </div>
                  <span
                    className={`rounded-lg px-2 py-0.5 text-[11px] font-bold uppercase ${
                      isPremium
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                        : isPro
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
                          : 'bg-slate-800/90 text-slate-300 border border-slate-700'
                    }`}
                  >
                    {isPremium
                      ? 'PREMIUM Actif'
                      : isPro
                        ? 'PRO Actif'
                        : profile?.statut_abonnement || 'Free'}
                  </span>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/10 p-3.5 flex flex-col justify-between gap-2.5">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                        {PLAN_PRICING.pro.label} · Quotidien
                      </span>
                      <p className="mt-1 font-mono-nums text-xl font-bold text-white">
                        {PLAN_PRICING.pro.price}{' '}
                        <span className="text-xs font-normal text-slate-300">/ mois</span>
                      </p>
                      <p className="text-[11px] text-slate-300">
                        {PLAN_PRICING.pro.tagline}
                      </p>
                    </div>
                    {!isPro && (
                      <button
                        type="button"
                        onClick={() => void handleSubscribeTier('pro')}
                        className="w-full min-h-[38px] rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition-colors"
                      >
                        Choisir PRO
                      </button>
                    )}
                  </div>

                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex flex-col justify-between gap-2.5">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                        {PLAN_PRICING.premium.label} · Tout inclus
                      </span>
                      <p className="mt-1 font-mono-nums text-xl font-bold text-white">
                        {PLAN_PRICING.premium.price}{' '}
                        <span className="text-xs font-normal text-slate-300">/ mois</span>
                      </p>
                      <p className="text-[11px] text-slate-300">
                        {PLAN_PRICING.premium.tagline}
                      </p>
                    </div>
                    {!isPremium && (
                      <button
                        type="button"
                        onClick={() => void handleSubscribeTier('premium')}
                        className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 text-xs font-bold text-slate-950 hover:bg-amber-300 transition-colors"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{isPro ? 'Passer PREMIUM' : 'Choisir PREMIUM'}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={restoringPurchases}
                    onClick={() => void handleRestorePurchases()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-cyan-400/50 hover:text-cyan-300 disabled:opacity-60 transition-colors"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${restoringPurchases ? 'animate-spin' : ''}`} />
                    <span>Restaurer mes achats</span>
                  </button>

                  {window.VtcPilotNative?.openSubscriptionManagement ? (
                    <button
                      type="button"
                      onClick={() => void window.VtcPilotNative?.openSubscriptionManagement?.()}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-slate-500 transition-colors"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Gérer sur Google Play</span>
                    </button>
                  ) : (
                    <a
                      href="https://play.google.com/store/account/subscriptions"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-slate-500 transition-colors"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Gérer sur Google Play</span>
                    </a>
                  )}
                </div>

                {billingNotice && (
                  <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-2 text-[11px] text-cyan-100">
                    {billingNotice}
                  </div>
                )}

                <p className="text-[11px] text-slate-300">
                  {SUBSCRIPTION_TERMS_TEXT}
                </p>
              </div>
            </div>

            {!isPremium && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-400">
                    Débloquer un module par vidéo (24 h) :
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_UNLOCK_FEATURES.filter((feat) => !FEATURE_META[feat].subscriptionOnly).map((feat) => {
                      const meta = FEATURE_META[feat];
                      return isFeatureUnlocked(feat) ? (
                        <UnlockCountdownBadge key={feat} feature={feat} showTitle />
                      ) : (
                        <button
                          key={feat}
                          type="button"
                          onClick={() => openPaywall(feat)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 px-2 py-0.5 text-[11px] text-slate-300 hover:border-cyan-400/60 hover:text-cyan-300"
                        >
                          <span>{meta.title}</span>
                          <span
                            className={`rounded px-1 py-0.5 text-[9px] font-bold uppercase ${
                              meta.requiredTier === 'premium'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-cyan-500/20 text-cyan-300'
                            }`}
                          >
                            {meta.requiredTier === 'premium' ? 'PREMIUM' : 'PRO'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {!isPro && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-slate-400">
                      Réservé aux abonnés PRO &amp; PREMIUM (sans essai vidéo) :
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_UNLOCK_FEATURES.filter((feat) => FEATURE_META[feat].subscriptionOnly).map((feat) => {
                        const meta = FEATURE_META[feat];
                        return (
                          <button
                            key={feat}
                            type="button"
                            onClick={() => openPaywall(feat)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200 hover:border-amber-400/70 transition-colors"
                          >
                            <Lock className="h-3 w-3 text-amber-300" />
                            <span>{meta.title}</span>
                            <span className="rounded bg-cyan-500/25 px-1 py-0.5 text-[9px] font-bold uppercase text-cyan-200">
                              PRO · 5 fav.
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tableau comparatif Gratuit / Vidéo / PRO / PREMIUM */}
            <div className="overflow-x-auto rounded-xl border border-slate-800/90 bg-[#0A1324]/85 backdrop-blur-sm">
              <table className="w-full min-w-[540px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-bold uppercase tracking-wider">
                    <th className="py-3 pl-4 pr-2 text-slate-400">Fonctionnalité</th>
                    <th className="py-3 px-2 text-center text-slate-300 w-[76px]">Gratuit</th>
                    <th className="py-3 px-2 text-center text-cyan-300 w-[84px]">
                      <span className="inline-flex items-center justify-center gap-1">
                        <PlayCircle className="h-3.5 w-3.5" />
                        Vidéo
                      </span>
                    </th>
                    <th className="py-3 px-2 text-center text-cyan-200 w-[92px] bg-cyan-500/10">
                      PRO
                    </th>
                    <th className="py-3 pl-2 pr-4 text-center text-amber-300 w-[104px] bg-amber-500/10">
                      <span className="inline-flex items-center justify-center gap-1">
                        <Crown className="h-3.5 w-3.5" />
                        PREMIUM
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {[
                    {
                      section: 'Inclus sans publicité',
                      rows: [
                        { label: 'Accueil, session, compteur auto & objectif mensuel', free: 'ok', video: 'ok', pro: 'ok', premium: 'ok' },
                        { label: 'Saisie manuelle des courses (plateforme & privées)', free: 'ok', video: 'ok', pro: 'ok', premium: 'ok' },
                        { label: 'Entretien, réparations & carburant (saisie manuelle)', free: 'ok', video: 'ok', pro: 'ok', premium: 'ok' },
                        { label: 'Alerte risque bouchons (temps annoncé vs réel)', free: 'ok', video: 'ok', pro: 'ok', premium: 'ok' },
                        { label: 'Jauge annuelle micro & suivi TVA CA3 (2027)', free: 'ok', video: 'ok', pro: 'ok', premium: 'ok' },
                        { label: 'GPS de base, réglages, guides & thème clair/sombre', free: 'ok', video: 'ok', pro: 'ok', premium: 'ok' },
                      ],
                    },
                    {
                      section: 'Modules PRO',
                      rows: [
                        { label: 'Scan OCR & Bulle flottante (captures courses)', free: 'no', video: '5 / jour', pro: 'Illimité', premium: 'Illimité' },
                        { label: 'Import CSV (Uber, Bolt, Heetch)', free: 'no', video: '24h', pro: 'Illimité', premium: 'Illimité' },
                        { label: 'Statistiques & Historique avancé', free: 'no', video: '24h', pro: 'Illimité', premium: 'Illimité' },
                        { label: 'Événements & Pics de demande VTC', free: 'no', video: '24h', pro: 'Illimité', premium: 'Illimité' },
                        { label: 'Radar gares SNCF (arrivées & départs en direct)', free: '1 favori', video: '24h', pro: 'Illimité', premium: 'Illimité' },
                        { label: 'Radar aéroports & recherche de vol (en direct)', free: 'no', video: 'no', pro: '5 favoris', premium: 'Illimité' },
                      ],
                    },
                    {
                      section: 'Modules PREMIUM (déblocables 24 h par vidéo)',
                      rows: [
                        { label: 'Scan OCR factures garage, carburant, péages & parkings', free: 'no', video: '3 / jour', pro: 'no', premium: 'Illimité' },
                        { label: 'Créneaux & Zones les plus rentables', free: 'no', video: '24h', pro: 'no', premium: 'Illimité' },
                        { label: 'Alertes retards, pics d’affluence & filtre TGV', free: 'no', video: '24h', pro: 'no', premium: 'Illimité' },
                        { label: 'Finances complètes (TVA, CA3, URSSAF & coût de revient/km)', free: 'no', video: '24h', pro: 'no', premium: 'Illimité' },
                        { label: 'Analyse comparative M vs M-1', free: 'no', video: '24h', pro: 'no', premium: 'Illimité' },
                        { label: 'Export comptable mensuel (CSV & PDF)', free: 'no', video: '24h', pro: 'no', premium: 'Illimité' },
                      ],
                    },
                    {
                      section: 'Confort & tarif',
                      rows: [
                        { label: 'Publicités vidéo', free: 'Sans', video: '1 / 24 h', pro: 'Zéro pub', premium: 'Zéro pub' },
                        {
                          label: 'Tarif',
                          free: '0 €',
                          video: '0 €',
                          pro: PLAN_PRICING.pro.price,
                          premium: PLAN_PRICING.premium.price,
                        },
                      ],
                    },
                  ].map((group) => (
                    <React.Fragment key={group.section}>
                      <tr className="bg-slate-900/70">
                        <td
                          colSpan={5}
                          className="py-1.5 pl-4 pr-4 text-[10px] font-bold uppercase tracking-wider text-slate-400"
                        >
                          {group.section}
                        </td>
                      </tr>
                      {group.rows.map((row) => (
                        <tr
                          key={row.label}
                          className="hover:bg-slate-800/35 transition-colors"
                        >
                          <td className="py-2.5 pl-4 pr-2 text-slate-200 leading-snug">
                            {row.label}
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            {row.free === 'ok' ? (
                              <Check className="mx-auto h-4 w-4 text-emerald-400" />
                            ) : row.free === 'no' ? (
                              <Minus className="mx-auto h-4 w-4 text-slate-600" />
                            ) : (
                              <span className="font-mono-nums text-[11px] font-semibold text-slate-300">
                                {row.free}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            {row.video === 'ok' ? (
                              <Check className="mx-auto h-4 w-4 text-emerald-400" />
                            ) : row.video === 'no' ? (
                              <Minus className="mx-auto h-4 w-4 text-slate-600" />
                            ) : row.video === '24h' ? (
                              <span className="rounded border border-cyan-500/35 bg-cyan-500/15 px-1.5 py-0.5 font-mono-nums text-[10px] font-bold text-cyan-300">
                                24 h
                              </span>
                            ) : (
                              <span className="font-mono-nums text-[11px] font-semibold text-cyan-300">
                                {row.video}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center bg-cyan-500/5">
                            {row.pro === 'ok' ? (
                              <Check className="mx-auto h-4 w-4 text-cyan-300" />
                            ) : row.pro === 'no' ? (
                              <Minus className="mx-auto h-4 w-4 text-slate-600" />
                            ) : (
                              <span className="font-mono-nums text-[11px] font-bold text-cyan-200">
                                {row.pro}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pl-2 pr-4 text-center bg-amber-500/5">
                            {row.premium === 'ok' ? (
                              <Check className="mx-auto h-4 w-4 text-amber-300" />
                            ) : (
                              <span className="font-mono-nums text-[11px] font-bold text-amber-300">
                                {row.premium}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-slate-800/80 px-4 py-2 text-[10px] text-slate-400">
                {SUBSCRIPTION_TERMS_TEXT}
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-cyan-500" />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Guides VTC-Profit Live
              </h2>
            </div>
            {onReplayOnboarding && (
              <button
                type="button"
                onClick={onReplayOnboarding}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/20 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Revoir le guide de démarrage</span>
              </button>
            )}
          </div>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {GUIDES.map((g) => (
              <div
                key={g.title}
                className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4"
              >
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{g.title}</h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {g.body}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Confidentialité, CGU & Suppression de compte (exigence Google Play) */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-500" />
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Confidentialité &amp; Compte
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  VTC-Profit Live v1.0.0 · Support : zzpouchain@gmail.com
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setLegalSection('privacy')}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                <span>Confidentialité</span>
              </button>
              <button
                type="button"
                onClick={() => setLegalSection('terms')}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <FileText className="h-3.5 w-3.5 text-cyan-500" />
                <span>CGU</span>
              </button>
              <a
                href="/confidentialite.html"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 transition-colors"
              >
                <span>Page légale publique</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          <div className="rounded-xl border border-rose-500/35 bg-rose-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-rose-600 dark:text-rose-300">
                Supprimer mon compte et toutes mes données
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Efface définitivement votre compte ({profile?.email || user?.email || 'utilisateur'})
                ainsi que toutes vos courses, analyses, charges, dépenses et temps de travail. Cette action
                est irréversible.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDeleteConfirmText('');
                setDeleteError(null);
                setShowDeleteModal(true);
              }}
              className="min-h-[42px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/50 bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 transition-colors whitespace-nowrap"
            >
              <Trash2 className="h-4 w-4" />
              <span>Supprimer mon compte</span>
            </button>
          </div>
        </section>
      </div>

      <LegalModal
        open={legalSection !== null}
        onClose={() => setLegalSection(null)}
        initialSection={legalSection || 'privacy'}
      />

      {showDeleteModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingAccount) {
              setShowDeleteModal(false);
            }
          }}
          className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-rose-500/40 bg-white dark:bg-[#111C33] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-500">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h3
                    id="delete-account-title"
                    className="font-display text-base font-bold text-slate-900 dark:text-white"
                  >
                    Confirmer la suppression
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Action définitive et irréversible
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setShowDeleteModal(false)}
                aria-label="Fermer"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Toutes vos courses, captures analysées, frais, temps de travail et préférences liés au compte{' '}
              <strong>{profile?.email || user?.email || ''}</strong> seront définitivement supprimés. Si
              vous avez un abonnement Google Play actif, pensez également à le résilier dans Google Play.
            </p>

            <form onSubmit={handleConfirmDeleteAccount} className="space-y-3">
              <div>
                <label
                  htmlFor="confirm-delete-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Tapez <span className="font-mono-nums font-bold text-rose-500">SUPPRIMER</span> pour
                  confirmer :
                </label>
                <input
                  id="confirm-delete-input"
                  type="text"
                  autoComplete="off"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="SUPPRIMER"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm font-mono-nums text-slate-900 dark:text-white focus:border-rose-500 focus:outline-none"
                />
              </div>

              {deleteError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
                  {deleteError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={() => setShowDeleteModal(false)}
                  className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={deletingAccount || deleteConfirmText.trim().toUpperCase() !== 'SUPPRIMER'}
                  className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{deletingAccount ? 'Suppression...' : 'Supprimer définitivement'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
