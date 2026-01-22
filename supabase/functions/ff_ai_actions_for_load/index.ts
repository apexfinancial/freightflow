import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), {
    status: s,
    headers: { "Content-Type": "application/json" },
  });

const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 80);

async function openaiJson(prompt: string) {
  const apiKey = Deno.env.get("OPENAI_API_KEY")!;
  const model = Deno.env.get("OPENAI_MODEL") ?? "gpt-5";

  const r = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      input: [
        { role: "system", content: "Return STRICT JSON only." },
        { role: "user", content: prompt },
      ],
    }),
  });

  if (!r.ok) throw new Error(await r.text());
  const j = await r.json();
  return JSON.parse(j.output_text ?? j.output?.[0]?.content?.[0]?.text);
}

serve(async (req) => {
  try {
    const { load_id } = await req.json();
    if (!load_id) return json({ error: "load_id required" }, 400);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    console.log("[AI Actions] start", load_id);

    // --- ensure summary exists
    let r = await fetch(
      `${supabaseUrl}/rest/v1/timeline_events?select=id,metadata&load_id=eq.${load_id}&event_type=eq.ai_summary&order=created_at.desc&limit=1`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
    );

    let rows = await r.json();

    if (!rows.length) {
      console.log("[AI Actions] no summary, generating");

      await fetch(`${supabaseUrl}/functions/v1/ff_ai_load_brief`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ load_id }),
      });

      r = await fetch(
        `${supabaseUrl}/rest/v1/timeline_events?select=id,metadata&load_id=eq.${load_id}&event_type=eq.ai_summary&order=created_at.desc&limit=1`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
      );
      rows = await r.json();
    }

    if (!rows.length) return json({ error: "summary_failed" }, 500);

    const aiData = rows[0].metadata?.data ?? rows[0].metadata;

    const prompt = `
Return JSON:
{
 "actions":[
   {"type":"docs|status|finance|carrier|shipper|risk|general","title":"...","priority":0-100}
 ]
}
Based on:
${JSON.stringify(aiData, null, 2)}
`;

    const out = await openaiJson(prompt);

    const actions = out.actions ?? [];

    const rowsToInsert = actions.map((a: any) => ({
      load_id,
      action_type: a.type ?? "general",
      title: a.title ?? "Follow up",
      priority: a.priority ?? 50,
      dedupe_key: `${load_id}:${a.type}:${slug(a.title)}`,
      metadata: a,
    }));

    const up = await fetch(
      `${supabaseUrl}/rest/v1/action_queue?on_conflict=organization_id,dedupe_key`,
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Prefer: "return=representation,resolution=merge-duplicates",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(rowsToInsert),
      },
    );

    if (!up.ok) throw new Error(await up.text());

    const inserted = await up.json();

    console.log("[AI Actions] complete", inserted.length);

    return json({ ok: true, actions: inserted });
  } catch (e) {
    console.error("[AI Actions] ERROR", e);
    return json({ ok: false, error: String(e) }, 500);
  }
});
