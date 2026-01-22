import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

async function openaiText(prompt: string) {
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
        { role: "system", content: "Return concise broker-grade JSON summary only." },
        { role: "user", content: prompt },
      ],
    }),
  });

  if (!r.ok) throw new Error(await r.text());
  const j = await r.json();
  return j.output_text ?? j.output?.[0]?.content?.[0]?.text ?? "";
}

serve(async (req) => {
  try {
    const { load_id } = await req.json();
    if (!load_id) return json({ error: "load_id required" }, 400);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const cooldownCheck = await fetch(
      `${supabaseUrl}/rest/v1/timeline_events?select=id,created_at,metadata&load_id=eq.${load_id}&event_type=eq.ai_summary&order=created_at.desc&limit=1`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
    );

    const rows = await cooldownCheck.json();

    if (rows.length) {
      const age = Date.now() - new Date(rows[0].created_at).getTime();
      if (age < 10 * 60 * 1000) {
        return json({ reused: true, event: rows[0] });
      }
    }

    const prompt = `Summarize the load lifecycle, risks, documents, carrier and financial posture for load ${load_id}. Return JSON.`;

    const text = await openaiText(prompt);

    const insert = await fetch(`${supabaseUrl}/rest/v1/timeline_events`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        load_id,
        event_type: "ai_summary",
        metadata: { data: JSON.parse(text) },
      }),
    });

    if (!insert.ok) throw new Error(await insert.text());

    return json({ ok: true });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});
