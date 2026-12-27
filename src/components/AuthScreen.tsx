import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, Mail, ShieldCheck, UserPlus } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { LegalModal } from './LegalModal';
import { PWAInstallButton } from './PWAInstallButton';

export const AuthScreen: React.FC = () => {
  const { signIn, signUp, resetPassword } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const [legalSection, setLegalSection] = useState<'privacy' | 'terms' | 'deletion' | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        await signIn(email, password);
      } else if (mode === 'signup') {
        await signUp(email, password);
        setMessage('Compte créé avec succès. Connexion en cours...');
      } else {
        await resetPassword(email);
        setMessage('Un e-mail de réinitialisation vient de vous être envoyé.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur de connexion';
      setError(
        msg.includes('Invalid login credentials')
          ? 'Identifiants incorrects. Vérifiez votre e-mail et mot de passe.'
          : msg
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between bg-slate-50 dark:bg-[#0B1324] px-4 py-8 sm:px-6">
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
          VTC-Profit Live
        </span>
        <PWAInstallButton compact />
      </div>

      <main className="mx-auto my-auto w-full max-w-md py-6">
        <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] shadow-xl shadow-slate-950/10">
          <div className="relative h-28 sm:h-32 w-full overflow-hidden bg-[#081020]">
            <img
              src="/assets/aistudio/Capture_d__cran_2026-11-27_235305_6ac9690d.png"
              alt="Connexion sécurisée VTC-Profit Live"
              className="h-full w-full object-cover object-center"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-white dark:from-[#111C33] via-[#081020]/30 to-transparent"
            />
          </div>

          <div className="px-6 pb-6 sm:px-8 sm:pb-8 -mt-10 relative z-10">
            <div className="flex flex-col items-center text-center">
              {!imgError ? (
                <img
                  src="/assets/aistudio/Logo_futuriste_automobile_VTC-PROFIT_dcd57f81.png"
                  alt="Logo VTC-Profit Live"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="h-20 w-20 rounded-2xl object-cover shadow-lg ring-4 ring-white dark:ring-[#111C33]"
                />
              ) : (
                <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-cyan-600 text-white font-display text-2xl font-bold shadow-lg ring-4 ring-white dark:ring-[#111C33]">
                  VP
                </div>
              )}

              <h1 className="mt-4 font-display text-2xl font-bold text-slate-900 dark:text-white text-balance">
                {mode === 'login'
                  ? 'Connexion Chauffeur'
                  : mode === 'signup'
                    ? 'Créer votre compte VTC'
                    : 'Mot de passe oublié'}
              </h1>
              <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                Analysez. Optimisez. Gagnez plus.
              </p>
            </div>

          <div className="mt-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 dark:bg-slate-900/80 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setMessage(null);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Se connecter
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
                setMessage(null);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'signup'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Créer un compte
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Adresse e-mail
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="chauffeur@exemple.fr"
                  className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 pl-10 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Mot de passe
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 pl-10 pr-12 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-300">
                {error}
              </div>
            )}

            {message && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {message}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-950/20 transition-colors hover:bg-emerald-500 disabled:opacity-60"
            >
              {mode === 'signup' ? <UserPlus className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}
              <span>
                {loading
                  ? 'Chargement...'
                  : mode === 'login'
                    ? 'Accéder au cockpit'
                    : mode === 'signup'
                      ? 'Créer mon compte'
                      : 'Envoyer le lien'}
              </span>
            </button>
          </form>

          <div className="mt-4 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'reset' ? 'login' : 'reset');
                setError(null);
                setMessage(null);
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              {mode === 'reset' ? 'Retour à la connexion' : 'Mot de passe oublié ?'}
            </button>
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              Données Supabase
            </span>
          </div>
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-md space-y-2 pt-3 text-center text-xs text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <button
            type="button"
            onClick={() => setLegalSection('privacy')}
            className="underline hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            Confidentialité
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setLegalSection('terms')}
            className="underline hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            CGU
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setLegalSection('deletion')}
            className="underline hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            Suppression de compte
          </button>
          <span aria-hidden="true">·</span>
          <a
            href="/confidentialite.html"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            Page légale
          </a>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-500">
          VTC-Profit Live · v1.0.0
        </p>
      </footer>

      <LegalModal
        open={legalSection !== null}
        onClose={() => setLegalSection(null)}
        initialSection={legalSection || 'privacy'}
      />
    </div>
  );
};
