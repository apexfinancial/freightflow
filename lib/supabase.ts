// lib/supabase.ts
import { createClient } from "@supabase/supabase-js";
import Constants from "expo-constants";
import "react-native-url-polyfill/auto";

type Extra = Record<string, any>;

const extra: Extra =
  (Constants.expoConfig?.extra as Extra) ??
  // Older Expo runtimes
  ((Constants as any).manifest?.extra as Extra) ??
  {};

// ✅ Prefer EXPO_PUBLIC_* from process.env first (Expo .env standard)
// ✅ Fall back to Constants.extra if you also set app.json/app.config.ts "extra"
const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL ??
  extra.EXPO_PUBLIC_SUPABASE_URL ??
  extra.SUPABASE_URL ??
  process.env.SUPABASE_URL;

const SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
  extra.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
  extra.SUPABASE_ANON_KEY ??
  process.env.SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  // ✅ Fail fast with a useful message
  throw new Error(
    [
      "[supabase] Missing Supabase env vars.",
      "Set these in your project root .env then restart Expo with `npx expo start -c`:",
      "EXPO_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co",
      "EXPO_PUBLIC_SUPABASE_ANON_KEY=<your anon key>",
    ].join("\n")
  );
}

// ✅ Single shared client for app
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

// -----------------------------------------------------------------------------
// Phase 11 Step 3: AI → Action Queue Automation helpers
// -----------------------------------------------------------------------------

export async function runAiActionsForLoad(loadId: string, opts?: { dryRun?: boolean; limit?: number }) {
  return supabase.functions.invoke("ff_ai_actions_for_load", {
    body: { load_id: loadId, dry_run: !!opts?.dryRun, limit: opts?.limit },
  });
}
