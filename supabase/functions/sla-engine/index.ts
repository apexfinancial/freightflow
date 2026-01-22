import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // ✅ Read caller JWT (if present) so we can run DB RPC in user context
    const authHeader = req.headers.get("authorization") ?? "";
    const jwt = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7)
      : null;

    // Optional JSON body for tuning the run
    const body = req.method === "POST"
      ? await req.json().catch(() => ({}))
      : {};
    const dry_run = Boolean(body?.dry_run ?? false);
    const max_loads = Number(body?.max_loads ?? 200);
    const load_id = (typeof body?.load_id === "string" && body.load_id.length)
      ? body.load_id
      : null;

    // ✅ READ FROM ENVIRONMENT VARIABLES (names only)
    const supabaseUrl = Deno.env.get("FF_SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("FF_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Missing Supabase environment variables",
        }),
        { status: 500, headers: corsHeaders },
      );
    }

    // IMPORTANT:
    // We still use the service role key as the API key (server-side only),
    // but we forward the caller's Authorization header so PostgREST uses the user's JWT.
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      global: {
        headers: authHeader ? { Authorization: authHeader } : {},
      },
    });

    // --- DEBUG: identity probe (remove after confirming) ---
    const { data: whoami, error: whoamiErr } = await supabase.rpc("ff_whoami");
    console.log("whoami rpc:", { whoami, whoamiErr, hasJwt: !!jwt });
    // --- end debug ---

    const { data, error } = await supabase.rpc("ff_run_sla_engine", {
      p_load_id: load_id,
      p_max_loads: max_loads,
      p_dry_run: dry_run,
    });

    if (error) {
      return new Response(
        JSON.stringify({ ok: false, error, whoami, whoamiErr }),
        { status: 500, headers: corsHeaders },
      );
    }

    return new Response(
      JSON.stringify({ ok: true, data, whoami }),
      { status: 200, headers: corsHeaders },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: String(err) }),
      { status: 500, headers: corsHeaders },
    );
  }
});
