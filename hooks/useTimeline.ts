import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';

export type TimelineEvent = {
  id: string;
  organization_id: string;
  entity_type: string;
  entity_id: string;
  load_id: string | null;
  event_type: string;
  title: string;
  body: string | null;
  metadata: any;
  is_pinned: boolean;
  is_private: boolean;
  actor_user_id: string | null;
  created_at: string;
};

export type TimelineFilter =
  | 'all'
  | 'note'
  | 'task'
  | 'document_added'
  | 'status'
  | 'exception'
  | 'ai_summary';

const safeLower = (v: any) => (typeof v === 'string' ? v.toLowerCase() : '');

export function useTimeline(loadId: string | null | undefined, refreshToken?: number) {
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [filter, setFilter] = useState<TimelineFilter>('all');

  // Prevent setState after unmount / rapid load switching
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const filtered = useMemo(() => {
    if (filter === 'all') return events;
    return events.filter((e) => safeLower(e.event_type) === filter);
  }, [events, filter]);

  const fetchTimeline = useCallback(async () => {
    if (!loadId) return;

    setLoading(true);
    setError(null);

    try {
      const { data, error: err } = await supabase
        .from('timeline_events')
        .select(
          'id,organization_id,entity_type,entity_id,load_id,event_type,title,body,metadata,is_pinned,is_private,actor_user_id,created_at'
        )
        .eq('load_id', loadId)
        .order('created_at', { ascending: false })
        .limit(200);

      if (err) throw err;
      if (!aliveRef.current) return;

      setEvents((data || []) as TimelineEvent[]);
    } catch (e: any) {
      if (!aliveRef.current) return;
      setError(e?.message || 'Failed to load timeline.');
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [loadId]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchTimeline();
    } finally {
      if (aliveRef.current) setRefreshing(false);
    }
  }, [fetchTimeline]);

  // initial load + refreshToken bumps
  useEffect(() => {
    fetchTimeline();
  }, [fetchTimeline, refreshToken]);

  const addNote = useCallback(
    async (title: string, body: string | null, isPrivate: boolean) => {
      if (!loadId) return { ok: false as const, error: 'Missing loadId' };

      try {
        const { error: err } = await supabase.rpc('ff_timeline_add_event', {
          p_entity_type: 'load',
          p_entity_id: loadId,
          p_load_id: loadId,
          p_event_type: 'note',
          p_title: title,
          p_body: body,
          p_metadata: { source: 'timeline_ui' },
          p_is_private: !!isPrivate,
          p_is_pinned: false,
        });

        if (err) throw err;

        await fetchTimeline();
        return { ok: true as const };
      } catch (e: any) {
        return { ok: false as const, error: e?.message || 'Failed to add note' };
      }
    },
    [fetchTimeline, loadId]
  );

  return {
    loading,
    refreshing,
    error,
    events: filtered,
    filter,
    setFilter,
    refresh,
    refetch: fetchTimeline,
    addNote,
  };
}
