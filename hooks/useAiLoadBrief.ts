import { useCallback, useState } from 'react';
import { supabase } from '../lib/supabase';

type Mode = 'summary' | 'actions' | 'both';

export type AiLoadBrief = {
  summary_bullets?: string[];
  broker_notes?: string;
  next_best_actions?: string[];
  watch_items?: string[];
  urgency?: 'low' | 'medium' | 'high';
};

export function useAiLoadBrief(loadId: string | null | undefined) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AiLoadBrief | null>(null);

  const run = useCallback(
    async (mode: Mode = 'both') => {
      if (!loadId) return null;
      setLoading(true);
      setError(null);
      try {
        const { data: resp, error: fnErr } = await supabase.functions.invoke('ff_ai_load_brief', {
          body: { load_id: loadId, mode },
        });

        if (fnErr) throw fnErr;
        if (!resp?.ok) throw new Error(resp?.error || 'AI function failed.');

        setData(resp.data as AiLoadBrief);
        return resp.data as AiLoadBrief;
      } catch (e: any) {
        setError(e?.message || 'Failed to generate AI brief.');
        setData(null);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [loadId]
  );

  return { loading, error, data, run, clear: () => setData(null) };
}
