import type { LoadEventRow, LoadStatusHistoryRow } from '../../lib/types/db';
import { log } from '../../lib/logger';

type SupabaseLike = any;

const withTimeout = async <T,>(p: Promise<T>, ms = 12000, label = 'request'): Promise<T> => {
  let t: any;
  const timeout = new Promise<T>((_, reject) => {
    t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(t);
  }
};

export function createLoadTimeline(opts: {
  supabase: SupabaseLike;
  rawId: string;
  isUuid: (v: string) => boolean;

  setEvents?: (v: LoadEventRow[]) => void;
  setEventsLoading?: (v: boolean) => void;

  setStatusHistory?: (v: LoadStatusHistoryRow[]) => void;
  setHistoryLoading?: (v: boolean) => void;
}) {
  const { supabase, rawId, isUuid, setEvents, setEventsLoading, setStatusHistory, setHistoryLoading } = opts;

  const fetchEvents = async (loadId?: string) => {
    log.debug('Timeline', 'fetchEvents start', { loadId: loadId ?? rawId });
    const id = (loadId ?? rawId ?? '').trim();
    if (!id || !isUuid(id)) return;

    setEventsLoading?.(true);
    try {
      const q = supabase
        .from('load_events')
        .select('*')
        .eq('load_id', id)
        .order('created_at', { ascending: false });

      const res = (await withTimeout(q as any, 12000, 'load_events')) as any;
      const { data, error } = res as { data: LoadEventRow[] | null; error: any };

      if (error) {
        log.error('Timeline', 'fetchEvents error', error);
        return;
      }

      setEvents?.(data ?? []);
    } catch (e) {
      log.error('Timeline', 'fetchEvents exception', e);
    } finally {
      setEventsLoading?.(false);
    }
  };

  const fetchStatusHistory = async (loadId?: string) => {
    log.debug('Timeline', 'fetchStatusHistory start', { loadId: loadId ?? rawId });
    const id = (loadId ?? rawId ?? '').trim();
    if (!id || !isUuid(id)) return;

    setHistoryLoading?.(true);
    try {
      const q = supabase
        .from('load_status_history')
        .select('id, load_id, old_status, new_status, changed_by, created_at')
        .eq('load_id', id)
        .order('created_at', { ascending: false });

      const res = (await withTimeout(q as any, 12000, 'load_status_history')) as any;
      const { data, error } = res as { data: LoadStatusHistoryRow[] | null; error: any };

      if (error) {
        log.error('Timeline', 'fetchStatusHistory error', error);
        return;
      }

      // normalize for UI compatibility
      const normalized: LoadStatusHistoryRow[] = (data ?? []).map((r) => ({ ...r, status: r.new_status }));
      setStatusHistory?.(normalized);
    } catch (e) {
      log.error('Timeline', 'fetchStatusHistory exception', e);
    } finally {
      setHistoryLoading?.(false);
    }
  };

  return { fetchEvents, fetchStatusHistory };
}
