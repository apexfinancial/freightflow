// lib/slaEngine.ts
import { supabase } from "./supabase"; // adjust path if yours differs

type SlaEngineResponse =
  | { ok: true; [k: string]: any }
  | { ok: false; error?: any; [k: string]: any };

export async function runSlaEngine(payload: Record<string, any> = {}) {
  // Get the signed-in user's access token (JWT)
  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr) throw sessionErr;

  const accessToken = sessionData.session?.access_token;
  if (!accessToken) throw new Error("Not signed in (missing access token).");

  // Call the Edge Function (uses your project's configured URL/key inside supabase client)
  const { data, error } = await supabase.functions.invoke<SlaEngineResponse>("sla-engine", {
    body: payload,
    headers: {
      // This is the critical piece: user JWT
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (error) throw error;
  return data;
}
