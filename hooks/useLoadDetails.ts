// hooks/useLoadDetails.ts

import { createLoadCore } from './load/useLoadCore';
import { createLoadDocuments } from './load/useLoadDocuments';
import { createLoadTimeline } from './load/useLoadTimeline';

type SupabaseLike = any;

export function useLoadDetails(opts: {
  supabase: SupabaseLike;
  rawId: string;
  isUuid: (v: string) => boolean;

  role?: any;
  actorCarrierId?: string | null;
  actorShipperId?: string | null;

  canUploadDocs?: boolean;
  isCarrier?: boolean;
  isBroker?: boolean;
  isShipper?: boolean;

  setLoad?: (v: any) => void;
  setLoading?: (v: boolean) => void;

  setDocuments?: (v: any) => void;
  setDocsLoading?: (v: boolean) => void;
  setUploadingDoc?: (v: boolean) => void;

  setEvents?: (v: any[]) => void;
  setEventsLoading?: (v: boolean) => void;

  setStatusHistory?: (v: any[]) => void;
  setHistoryLoading?: (v: boolean) => void;

  fetchDocFlags?: (id: string) => Promise<void> | void;
}) {
  const core = createLoadCore({
    supabase: opts.supabase,
    rawId: opts.rawId,
    isUuid: opts.isUuid,
    setLoad: opts.setLoad,
    setLoading: opts.setLoading,
  });

  const timeline = createLoadTimeline({
    supabase: opts.supabase,
    rawId: opts.rawId,
    isUuid: opts.isUuid,
    setEvents: opts.setEvents,
    setEventsLoading: opts.setEventsLoading,
    setStatusHistory: opts.setStatusHistory,
    setHistoryLoading: opts.setHistoryLoading,
  });

  const docs = createLoadDocuments({
    supabase: opts.supabase,
    rawId: opts.rawId,
    isUuid: opts.isUuid,
    role: opts.role,
    actorCarrierId: opts.actorCarrierId,
    actorShipperId: opts.actorShipperId,
    canUploadDocs: opts.canUploadDocs,
    isCarrier: opts.isCarrier,
    isBroker: opts.isBroker,
    isShipper: opts.isShipper,
    setDocuments: opts.setDocuments,
    setDocsLoading: opts.setDocsLoading,
    setUploadingDoc: opts.setUploadingDoc,
    fetchDocFlags: opts.fetchDocFlags,
  });

  return {
    // Core
    fetchLoad: core.fetchLoad,

    // Timeline
    fetchEvents: timeline.fetchEvents,
    fetchStatusHistory: timeline.fetchStatusHistory,

    // Documents
    fetchDocs: docs.fetchDocs,
    uploadDocumentForLoad: async ({ loadId, docType }: { loadId: string; docType: string }) => {
      return (docs as any).uploadDocumentForLoad?.({ loadId, docType });
    },

    // Phase 11 Step 3: AI Action Queue
    fetchActionsForLoad: async (loadId: string) => {
      return opts.supabase
        .from('action_queue')
        .select('*')
        .eq('load_id', loadId)
        .eq('status', 'open')
        .order('priority', { ascending: false });
    },
  };
}

export default useLoadDetails;
