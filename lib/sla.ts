import { supabase } from "./supabase";

export async function runSlaEngine(opts?: {
  loadId?: string;
  maxLoads?: number;
  dryRun?: boolean;
}) {
  const { data, error } = await supabase.functions.invoke("sla-engine", {
    body: {
      load_id: opts?.loadId ?? null,
      max_loads: opts?.maxLoads ?? 50,
      dry_run: opts?.dryRun ?? false,
    },
  });

  if (error) {
    console.error("[SLA] invoke error", error);
    throw error;
  }

  return data;
}
