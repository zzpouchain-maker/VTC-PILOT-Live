const USER_ID_TABLES = [
  'courses',
  'courses_prives',
  'course_analyse',
  'charges_fixes',
  'depense_ponctuelle',
  'TempsdeTravailJournalier',
  'user_unlocks',
  'ocr_daily_usage',
] as const;

interface VerifiedSupabaseUser {
  id: string;
  email?: string;
}

async function getVerifiedSupabaseUser(
  authHeader: string | undefined,
  supabaseOrigin: string,
  supabaseAnonKey: string
): Promise<
  | { ok: true; user: VerifiedSupabaseUser; token: string }
  | { ok: false; status: number; error: string }
> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Authentification requise pour supprimer votre compte.',
    };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (token.length < 20) {
    return {
      ok: false,
      status: 401,
      error: 'Session invalide. Reconnectez-vous puis réessayez.',
    };
  }

  try {
    const userRes = await fetch(`${supabaseOrigin}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey,
      },
      signal: AbortSignal.timeout(6000),
    });

    if (!userRes.ok) {
      return {
        ok: false,
        status: 401,
        error: 'Session expirée ou non autorisée. Reconnectez-vous puis réessayez.',
      };
    }

    const userJson = (await userRes.json()) as Partial<VerifiedSupabaseUser>;
    if (!userJson?.id || typeof userJson.id !== 'string') {
      return {
        ok: false,
        status: 401,
        error: 'Utilisateur introuvable ou session invalide.',
      };
    }

    return {
      ok: true,
      user: { id: userJson.id, email: userJson.email },
      token,
    };
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Impossible de vérifier votre session pour le moment. Réessayez.',
    };
  }
}

export async function deleteSupabaseAccount(
  authHeader: string | undefined
): Promise<{ status: number; body: Record<string, unknown> }> {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      status: 500,
      body: { error: 'Configuration Supabase manquante côté serveur.' },
    };
  }

  let supabaseOrigin: string;
  try {
    supabaseOrigin = new URL(supabaseUrl).origin;
  } catch {
    return {
      status: 500,
      body: { error: 'URL Supabase invalide côté serveur.' },
    };
  }

  const verified = await getVerifiedSupabaseUser(authHeader, supabaseOrigin, supabaseAnonKey);
  if (!verified.ok) {
    return {
      status: verified.status,
      body: { error: verified.error },
    };
  }

  const userId = verified.user.id;
  const userToken = verified.token;

  // 1. Primary path: security definer RPC public.delete_my_account()
  try {
    const rpcRes = await fetch(`${supabaseOrigin}/rest/v1/rpc/delete_my_account`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
        apikey: supabaseAnonKey,
      },
      body: '{}',
      signal: AbortSignal.timeout(10000),
    });

    if (rpcRes.ok) {
      return {
        status: 200,
        body: {
          ok: true,
          deletedAuthUser: true,
          method: 'rpc',
        },
      };
    }

    const rpcText = await rpcRes.text();
    let rpcCode = '';
    try {
      const parsed = JSON.parse(rpcText) as { code?: string };
      rpcCode = String(parsed.code || '');
    } catch {
      rpcCode = '';
    }

    // If RPC exists and rejected auth/permissions, do not mask unexpected error unless PGRST202/404
    if (rpcRes.status !== 404 && rpcCode !== 'PGRST202') {
      if (rpcRes.status === 401 || rpcRes.status === 403 || rpcCode === '28000') {
        return {
          status: 401,
          body: { error: 'Session expirée ou non autorisée. Reconnectez-vous puis réessayez.' },
        };
      }
    }
  } catch {
    // Fall through to REST + Admin fallback
  }

  // 2. Fallback path: delete user rows via REST (service role if configured, otherwise user JWT)
  const restBearer = serviceRoleKey || userToken;
  const restApiKey = serviceRoleKey || supabaseAnonKey;
  const encodedUid = encodeURIComponent(userId);

  for (const table of USER_ID_TABLES) {
    try {
      await fetch(`${supabaseOrigin}/rest/v1/${table}?user_id=eq.${encodedUid}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${restBearer}`,
          apikey: restApiKey,
        },
        signal: AbortSignal.timeout(6000),
      });
    } catch {
      // Continue deleting remaining tables
    }
  }

  try {
    await fetch(`${supabaseOrigin}/rest/v1/users?id=eq.${encodedUid}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${restBearer}`,
        apikey: restApiKey,
      },
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    // Continue
  }

  // 3. Delete auth.users if SUPABASE_SERVICE_ROLE_KEY is configured on server
  let deletedAuthUser = false;
  if (serviceRoleKey) {
    try {
      const adminRes = await fetch(`${supabaseOrigin}/auth/v1/admin/users/${encodedUid}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
        },
        signal: AbortSignal.timeout(8000),
      });
      deletedAuthUser = adminRes.ok;
    } catch {
      deletedAuthUser = false;
    }
  }

  return {
    status: 200,
    body: {
      ok: true,
      deletedAuthUser,
      method: deletedAuthUser ? 'admin' : 'tables_only',
    },
  };
}
