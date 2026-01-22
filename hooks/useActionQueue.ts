import { supabase } from "@/lib/supabase";
import { useCallback, useEffect, useMemo, useState } from "react";

export type ActionQueueRow = {
  id: string;
  org_id: string;
  load_id: string;
  type: string | null;
  title: string | null;
  reasons: any; // jsonb
  priority: number | null;
  due_at: string | null;
  status: string | null;
  created_at: string | null;
  updated_at: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  dedupe_key: string | null;
};

function normalizeReasons(reasons: any): string[] {
  if (!reasons) return [];
  if (Array.isArray(reasons)) {
    return reasons
      .map((r) => (typeof r === "string" ? r : r?.reason || r?.text || null))
      .filter(Boolean);
  }
  if (typeof reasons === "string") return [reasons];
  return [];
}

export function useActionQueue(loadId?: string) {
  const [actions, setActions] = useState<ActionQueueRow[]>([]);
  const [loading, setLoading] = useState<boolean>(!!loadId);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchActions = useCallback(async () => {
    if (!loadId) return;
    setError(null);

    try {
      const { data, error } = await supabase.rpc("list_actions_for_load", {
        p_load_id: loadId,
      });

      if (error) throw error;
      setActions((data as ActionQueueRow[]) ?? []);
    } catch (e: any) {
      setError(e?.message ?? "Failed to load actions");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [loadId]);

  useEffect(() => {
    if (!loadId) return;
    setLoading(true);
    fetchActions();
  }, [loadId, fetchActions]);

  const refetch = useCallback(async () => {
    setRefreshing(true);
    await fetchActions();
  }, [fetchActions]);

  const completeAction = useCallback(
    async (actionId: string) => {
      // optimistic remove
      const prev = actions;
      setActions((cur) => cur.filter((a) => a.id !== actionId));

      const { error } = await supabase.rpc("complete_action", {
        p_action_id: actionId,
      });

      if (error) {
        // rollback
        setActions(prev);
        throw error;
      }
    },
    [actions]
  );

  const view = useMemo(() => {
    return actions.map((a) => ({
      ...a,
      reasonsText: normalizeReasons(a.reasons),
    }));
  }, [actions]);

  return { actions: view, loading, refreshing, error, refetch, completeAction };
}
