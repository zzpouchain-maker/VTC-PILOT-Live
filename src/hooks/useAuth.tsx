import React, { createContext, useContext, useEffect, useState } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { UserProfile } from '../types/vtc';

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<{ deletedAuthUser: boolean }>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const loadOrCreateProfile = async (authUser: User) => {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();

      if (!error && data) {
        setProfile(data as UserProfile);
        return;
      }

      if (!data) {
        const newRow = {
          id: authUser.id,
          email: authUser.email || '',
          statut_abonnement: 'Free',
        };
        const { data: inserted } = await supabase
          .from('users')
          .upsert(newRow, { onConflict: 'id' })
          .select()
          .maybeSingle();
        setProfile((inserted as UserProfile) || newRow);
      }
    } catch {
      setProfile({
        id: authUser.id,
        email: authUser.email || '',
        statut_abonnement: 'Free',
      });
    }
  };

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      setUser(data.session?.user ?? null);
      if (data.session?.user) {
        loadOrCreateProfile(data.session.user).finally(() => {
          if (mounted) setLoading(false);
        });
      } else {
        setLoading(false);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      if (nextSession?.user) {
        loadOrCreateProfile(nextSession.user);
      } else {
        setProfile(null);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
  };

  const signUp = async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
    if (error) throw error;
    if (data.user) {
      await loadOrCreateProfile(data.user);
    }
  };

  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.origin,
    });
    if (error) throw error;
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    setProfile(null);
  };

  const deleteAccount = async (): Promise<{ deletedAuthUser: boolean }> => {
    if (!user) {
      throw new Error('Aucun compte connecté.');
    }
    const uid = user.id;

    // 1. Remove any temporary OCR captures stored in Storage for this user
    try {
      const { data: files } = await supabase.storage.from('ocr-captures').list(uid);
      if (files && files.length > 0) {
        const paths = files.map((f) => `${uid}/${f.name}`);
        await supabase.storage.from('ocr-captures').remove(paths);
      }
    } catch {
      // Ignore missing bucket or storage errors
    }

    // 2. Call server-side account deletion endpoint (RPC / Admin / REST)
    let deletedAuthUser = false;
    const accessToken = session?.access_token;
    if (accessToken) {
      try {
        const res = await fetch('/api/account', {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });
        const payload = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          deletedAuthUser?: boolean;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(payload.error || 'Échec de la suppression du compte.');
        }
        deletedAuthUser = Boolean(payload.deletedAuthUser);
      } catch (err) {
        if (err instanceof Error && err.message && !err.message.includes('Failed to fetch')) {
          throw err;
        }
      }
    }

    // 3. Belt-and-suspenders client cleanup if auth user wasn't deleted by RPC/Admin yet
    if (!deletedAuthUser) {
      const userTables = [
        'courses',
        'courses_prives',
        'course_analyse',
        'charges_fixes',
        'depense_ponctuelle',
        'TempsdeTravailJournalier',
        'user_unlocks',
      ];
      await Promise.allSettled([
        ...userTables.map((table) => supabase.from(table).delete().eq('user_id', uid)),
        supabase.from('users').delete().eq('id', uid),
      ]);
    }

    // 4. Clear user-scoped localStorage data
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && (key.includes(uid) || key.startsWith('vtc_pilot_'))) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {
      // Ignore storage errors
    }

    // 5. Sign out cleanly
    try {
      await supabase.auth.signOut();
    } catch {
      // User may already be invalidated in auth.users
    }
    setSession(null);
    setUser(null);
    setProfile(null);

    return { deletedAuthUser };
  };

  const refreshProfile = async () => {
    if (user) await loadOrCreateProfile(user);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        loading,
        signIn,
        signUp,
        resetPassword,
        signOut,
        deleteAccount,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
