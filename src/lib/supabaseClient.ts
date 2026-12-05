import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let browserClient: SupabaseClient | null = null;

/**
 * Browser-safe Supabase client using ONLY public VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.
 * Service role keys, Firebase admin credentials, and session secrets are strictly server-side.
 */
export function getBrowserSupabaseClient(): SupabaseClient | null {
  if (browserClient) return browserClient;

  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

  if (!url || !anonKey) {
    return null;
  }

  browserClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  return browserClient;
}
