// Supabase Edge Function: ff_job_worker
// Purpose: Process queued FreightFlow jobs (ff_job_queue) in small batches.
// Runs safely via cron/scheduler and can also be called manually for immediate processing.

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";


function requireEnv(name: string, fallback?: string): string {
  const v = Deno.env.get(name) ?? fallback ?? "";
  if (!v) throw new Error(`Missing required secret: ${name}`);
  return v;
}


type Json = Record<string, unknown>;

function json(body: Json, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function getBearer(req: Request): string | null {
  const h = req.headers.get("authorization") ?? req.headers.get("Authorization");
  if (!h) return null;
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m?.[1] ?? null;
}

serve(async (req) => {
  try {
    const SUPABASE_URL = requireEnv("FF_SUPABASE_URL", Deno.env.get("SUPABASE_URL") ?? "");
    const SERVICE_ROLE = Deno.env.get("FF_SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!SUPABASE_URL || !SERVICE_ROLE) {
      return json(
        { ok: false, error: "Missing FF_SUPABASE_URL or FF_SUPABASE_SERVICE_ROLE_KEY secrets (or legacy SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY)." },
        500,
      );
    }

    // Require a bearer token for manual + scheduled calls.
    // For scheduled calls, send: Authorization: Bearer <SERVICE_ROLE_KEY>
    const bearer = getBearer(req);
    if (!bearer) {
      return json({ ok: false, error: "Missing Authorization: Bearer <key> header." }, 401);
    }

    // Allow only service role by default. Optionally allow anon for debugging.
    const ANON = Deno.env.get("FF_SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY");
    if (bearer !== SERVICE_ROLE && (!!ANON && bearer !== ANON)) {
      return json({ ok: false, error: "Unauthorized token." }, 403);
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${SERVICE_ROLE}` } },
    });

    const url = new URL(req.url);

    let limit = 25;
    const qs = url.searchParams.get("limit");
    if (qs) {
      const v = Number(qs);
      if (Number.isFinite(v) && v > 0 && v <= 500) limit = Math.floor(v);
    } else if (req.method !== "GET") {
      try {
        const body = await req.json().catch(() => null);
        const v = (body as any)?.limit;
        if (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 500) limit = Math.floor(v);
      } catch {
        // ignore
      }
    }

    const { data, error } = await supabase.rpc("ff_process_job_queue", { p_limit: limit });
    if (error) {
      return json({ ok: false, error: error.message }, 500);
    }

    const processed = Array.isArray(data) ? data.length : 0;
    const errors = Array.isArray(data) ? data.filter((r: any) => r?.status === "error").length : 0;

    return json({
      ok: true,
      processed,
      errors,
      limit,
      rows: data ?? [],
      ts: new Date().toISOString(),
    });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});
