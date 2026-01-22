// Central DB contracts for FreightFlow (Phase 1 Step 2)
// Keep these types aligned with your Supabase public schema.
// Tip: when schema changes, update here first — then TypeScript will guide the rest.

export type UUID = string;

export type LoadRow = {
  id: UUID;
  broker_id?: UUID | null;
  carrier_id?: UUID | null;
  shipper_id?: UUID | null;

  // Common fields (keep optional to avoid regressions across screens)
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;

  // Allow additional columns without breaking compile
  [key: string]: any;
};

export type LoadEventRow = {
  id: UUID;
  load_id: UUID;
  type?: string | null;
  message?: string | null;
  created_at?: string | null;
  created_by?: UUID | null;

  [key: string]: any;
};

export type LoadStatusHistoryRow = {
  id: UUID;
  load_id: UUID;
  old_status: string | null;
  new_status: string | null;
  changed_by: UUID | null;
  created_at: string;

  // Back-compat: some UI components historically expect `status`
  status?: string | null;

  [key: string]: any;
};

export type LoadFileRow = {
  id: UUID;
  load_id: UUID;
  name?: string | null;
  type?: string | null;
  path?: string | null;
  url?: string | null;
  mime_type?: string | null;
  size_bytes?: number | null;
  created_at?: string | null;

  uploaded_by?: UUID | null;
  broker_id?: UUID | null;
  carrier_id?: UUID | null;
  shipper_id?: UUID | null;

  [key: string]: any;
};
