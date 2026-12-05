import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseEnv } from './env';

let adminClientInstance: SupabaseClient | null = null;
let cachedAdminUrl = '';

/**
 * Server-only Supabase Admin client using SUPABASE_SERVICE_ROLE_KEY.
 * Never expose this client or its key to browser code.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const { supabaseUrl, supabaseServiceRoleKey } = requireSupabaseEnv();

  if (adminClientInstance && cachedAdminUrl === supabaseUrl) {
    return adminClientInstance;
  }

  cachedAdminUrl = supabaseUrl;
  adminClientInstance = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });

  return adminClientInstance;
}

/**
 * Fresh server-side anon client (stateless) used for auth.verifyOtp session exchange
 * and bearer token verification via auth.getUser.
 */
export function createSupabaseAnonClient(): SupabaseClient {
  const { supabaseUrl, supabaseAnonKey } = requireSupabaseEnv();
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Per-request user-scoped Supabase client authenticated with the rider's Bearer JWT.
 * Ensures PostgreSQL RLS policies and RPCs (e.g. rider_my_deliveries,
 * rider_mark_picked_up, rider_complete_delivery) execute as auth.uid() = rider's auth_user_id.
 */
export function createSupabaseUserClient(accessToken: string): SupabaseClient {
  const { supabaseUrl, supabaseAnonKey } = requireSupabaseEnv();
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
