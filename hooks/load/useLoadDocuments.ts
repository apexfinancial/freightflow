import * as DocumentPicker from 'expo-document-picker';
import { Alert, InteractionManager } from 'react-native';

type SupabaseLike = any;

type UploadArgs = {
  loadId: string;
  docType: string;
};

type FetchArgs = string | { loadId: string };

type Ctx = {
  supabase: SupabaseLike;

  // compatibility with useLoadDetails.ts
  rawId?: string;
  isUuid?: (v: string) => boolean;

  role?: any;
  actorCarrierId?: string | null;
  actorShipperId?: string | null;

  canUploadDocs?: boolean;
  isCarrier?: boolean;
  isBroker?: boolean;
  isShipper?: boolean;

  fetchDocFlags?: (loadId: string) => Promise<void> | void;

  // state setters
  setDocuments?: (docs: any[]) => void;
  setDocsLoading?: (v: boolean) => void;
  setUploadingDoc?: (v: boolean) => void;

  // optional overrides
  bucket?: string;
};

let inFlightPickOrUpload: Promise<any> | null = null;

function safeName(name?: string | null) {
  const base = (name || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.length > 120 ? base.slice(-120) : base;
}

async function uriToBlob(uri: string): Promise<Blob> {
  const res = await fetch(uri);
  return await res.blob();
}

async function getUid(supabase: SupabaseLike): Promise<string | null> {
  try {
    const r = await supabase.auth.getUser();
    return r?.data?.user?.id || null;
  } catch {
    return null;
  }
}

/**
 * OPTION A FIX:
 * Force the timeout helper to return Promise<any> so TS doesn't infer {} and break `.error` access.
 */
function withTimeout(p: Promise<any>, ms: number, label: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`[Timeout] ${label} exceeded ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

function errToString(e: any) {
  if (!e) return 'Unknown error';
  if (typeof e === 'string') return e;
  if (e?.message) return e.message;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

export function createLoadDocuments(ctx: Ctx) {
  const { supabase, setDocuments, setDocsLoading, setUploadingDoc } = ctx;
  const bucket = ctx.bucket || 'load-documents';

  async function fetchDocs(arg: FetchArgs) {
    const loadId = typeof arg === 'string' ? arg : arg?.loadId;
    if (!loadId) return [];

    setDocsLoading?.(true);
    try {
      const res = await withTimeout(
        supabase
          .from('documents')
          .select('*')
          .eq('load_id', loadId)
          .order('created_at', { ascending: false }),
        45000,
        'fetchDocs'
      );

      if (res?.error) throw res.error;

      const rows = (res?.data || []) as any[];
      setDocuments?.(rows);

      // optional: keep doc flags in sync if parent passed a hook
      try {
        await ctx.fetchDocFlags?.(loadId);
      } catch {}

      return rows;
    } finally {
      setDocsLoading?.(false);
    }
  }

  async function uploadDocumentForLoad(args: UploadArgs) {
    // Only one picker/upload globally at a time
    if (inFlightPickOrUpload) return inFlightPickOrUpload;

    const run = (async () => {
      try {
        if (ctx.canUploadDocs === false) {
          throw new Error('You do not have permission to upload documents for this load.');
        }

        console.log('[Docs] pick start', { loadId: args.loadId, docType: args.docType });

        // iOS + Expo Go: calling DocumentPicker immediately after closing a modal/bottom-sheet
        // can fail to present the native UI. Give React Native a tick and wait for interactions to finish.
        await new Promise<void>((resolve) => InteractionManager.runAfterInteractions(() => resolve()));
        await new Promise((r) => setTimeout(r, 300));

        console.log('[Docs] picker open');

        // IMPORTANT (iOS): do NOT wrap the native picker in a JS timeout.
        // The user can legitimately take >45s to choose a file, and rejecting early can leave
        // the picker "in limbo" which then triggers: "Another document picker is already open".
        const picked = (await (DocumentPicker.getDocumentAsync({
          multiple: false,
          copyToCacheDirectory: true,
          type: '*/*',
        }) as any)) as any;
        console.log('[Docs] picker result', { canceled: (picked as any)?.canceled, assets: !!(picked as any)?.assets });

        if ((picked as any)?.canceled) {
          console.log('[Docs] pick canceled');
          return { canceled: true };
        }

        const asset = (picked as any)?.assets?.[0] ?? (picked as any);
        if (!asset?.uri) throw new Error('No file selected (missing uri).');

        // Only flip "uploading" after we actually have a file.
        setUploadingDoc?.(true);

        console.log('[Docs] picked', { name: asset.name, size: asset.size, mimeType: asset.mimeType });

        const uid = await withTimeout(getUid(supabase), 15000, 'auth.getUser');
        if (!uid) throw new Error('Not authenticated. Please sign in again.');

        const filename = safeName(asset.name);
        const ts = new Date().toISOString().replace(/[:.]/g, '-');

        // Storage path: uid first segment (commonly required by Storage RLS)
        const path = `${uid}/${args.loadId}/${args.docType}/${ts}__${filename}`;

        console.log('[Docs] blob start');
        const blob = await withTimeout(uriToBlob(asset.uri), 45000, 'uriToBlob');
        console.log('[Docs] blob ok', { bytes: (blob as any)?.size });

        console.log('[Docs] storage upload start', { bucket, path });
        const upRes = await withTimeout(
          supabase.storage.from(bucket).upload(path, blob, {
            upsert: false,
            contentType: asset.mimeType || 'application/octet-stream',
          }),
          45000,
          'storage.upload'
        );

        if (upRes?.error) {
          console.log('[Docs] storage upload error', upRes.error);
          throw upRes.error;
        }

        console.log('[Docs] storage upload ok');

        const insertPayload: any = {
          load_id: args.loadId,
          type: args.docType,
          name: filename,
          bucket,
          path,
          file_path: path,
          mime_type: asset.mimeType || null,
          size_bytes: asset.size || null,
          user_id: uid,
          uploaded_by: uid,
        };

        console.log('[Docs] db insert start', { table: 'documents' });
        const insRes = await withTimeout(supabase.from('documents').insert(insertPayload), 45000, 'documents.insert');

        if (insRes?.error) {
          console.log('[Docs] db insert error', insRes.error);
          try {
            await supabase.storage.from(bucket).remove([path]);
          } catch {}
          throw insRes.error;
        }

        console.log('[Docs] db insert ok, refresh docs');
        await withTimeout(fetchDocs(args.loadId), 45000, 'fetchDocs.refresh');
        console.log('[Docs] refresh ok');

        return { ok: true };
      } catch (e: any) {
        const msg = errToString(e);
        console.log('[Docs] upload failed', msg, e);
        Alert.alert('Upload failed', msg);
        throw e;
      } finally {
        setUploadingDoc?.(false);
      }
    })();

    inFlightPickOrUpload = run;

    try {
      return await run;
    } finally {
      inFlightPickOrUpload = null;
    }
  }

  return {
    fetchDocs,
    uploadDocumentForLoad,
  };
}