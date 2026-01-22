// lib/load-details/preamble.ts
// Extracted from app/(tabs)/loads/[id].tsx to reduce file size with no behavior changes.

export type LoadRow = {
  id: string;
  reference?: string | null;
  carrier_id?: string | null;
  shipper_id?: string | null;

  shipper_name?: string | null; // UI-only (joined)
  carrier_name?: string | null; // UI-only (joined)

  origin_city?: string | null;
  origin_state?: string | null;
  destination_city?: string | null;
  destination_state?: string | null;

  status?: string | null;

  revenue?: number | null;
  cost?: number | null;

  pickup_date?: string | null;
  delivery_date?: string | null;

  notes?: string | null;

  broker_rate?: number | null;
  carrier_rate?: number | null;
  fuel_cost?: number | null;
  accessorials?: number | null;
  margin?: number | null;

  posted_at?: string | null;
  covered_at?: string | null;
  minutes_to_cover?: number | null;

  equipment?: string | null;
  pickup_time?: string | null;
  weight_lbs?: number | null;

  // ✅ Step 3 additions
  checklist?: Record<string, boolean> | null;
  dispatched_at?: string | null;
  delivered_at?: string | null;
  invoiced_at?: string | null;
  paid_at?: string | null;

  created_at?: string | null;
};

export type AlertType = 'LOW_MARGIN' | 'LATE_PICKUP' | 'LATE_DELIVERY';

export const TERMINAL_STATUSES = new Set([
  'DELIVERED',
  'COMPLETED',
  'CANCELLED',
  'CANCELED',
  'VOID',
]);

export const normStatus = (s?: string | null) => (s || '').trim().toUpperCase();

export const safeNum = (v: any) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : null;
};

export const toDateOnly = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  // normalize to local date start for "past due" checks
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

export const todayStart = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};

export type LoadHealthTier = 'GREEN' | 'YELLOW' | 'RED';

export type LoadHealth = {
  tier: LoadHealthTier;
  score: number; // 0-100 (higher is better)
  reasons: string[];
};

export const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

export const calcLoadHealth = (l: LoadRow, carrierScore?: number | null): LoadHealth => {
  const reasons: string[] = [];

  // Margin
  const brokerRate = safeNum((l as any).broker_rate) ?? safeNum((l as any).revenue) ?? 0;
  const carrierRate = safeNum((l as any).carrier_rate) ?? safeNum((l as any).cost) ?? 0;
  const fuel = safeNum((l as any).fuel_cost) ?? 0;
  const acc = safeNum((l as any).accessorials) ?? 0;
  const marginDollars = safeNum((l as any).margin) ?? (brokerRate - (carrierRate + fuel + acc));
  const marginPct = brokerRate > 0 ? (marginDollars / brokerRate) * 100 : 0;

  if (brokerRate > 0 && marginPct < 10) reasons.push(`Low margin (${marginPct.toFixed(1)}%)`);

  // Time risk (pickup)
  const pickup = l.pickup_date ? new Date(`${l.pickup_date}T00:00:00`) : null;
  const now = new Date();
  const hrsToPickup = pickup ? (pickup.getTime() - now.getTime()) / (1000 * 60 * 60) : null;

  // If pickup is today or past due, call it out
  const pickupDateOnly = toDateOnly(l.pickup_date);
  const isPickupPastDue = pickupDateOnly ? pickupDateOnly.getTime() < todayStart().getTime() : false;
  if (isPickupPastDue) reasons.push('Pickup date is past due');

  // Carrier risk (score)
  const cs = carrierScore != null ? Number(carrierScore) : null;
  if (cs != null && cs < 70) reasons.push(`Low carrier score (${cs})`);

  // Score model: start at 100 and subtract risk penalties
  let penalty = 0;

  // margin penalties
  if (brokerRate > 0) {
    if (marginPct < 5) penalty += 35;
    else if (marginPct < 10) penalty += 18;
    else if (marginPct < 12) penalty += 8;
  }

  // pickup urgency penalties (only if we have a date)
  if (hrsToPickup != null) {
    if (hrsToPickup < 0) penalty += 30;
    else if (hrsToPickup <= 6) penalty += 18;
    else if (hrsToPickup <= 24) penalty += 10;
  }

  // carrier penalties
  if (cs != null) {
    if (cs < 60) penalty += 25;
    else if (cs < 70) penalty += 15;
    else if (cs < 80) penalty += 8;
  } else {
    // unknown carrier score is mild risk (until we have data)
    penalty += 5;
  }

  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));

  const tier: LoadHealthTier =
    score >= 80 ? 'GREEN' : score >= 60 ? 'YELLOW' : 'RED';

  // If we had no reasons but score is not green, add a generic one
  if (reasons.length === 0 && tier !== 'GREEN') reasons.push('Higher-than-normal risk');

  return { tier, score, reasons };
};

export const healthLabel = (h: LoadHealth) => {
  if (h.tier === 'GREEN') return `Healthy • ${h.score}`;
  if (h.tier === 'YELLOW') return `Watch • ${h.score}`;
  return `High Risk • ${h.score}`;
};

export const healthToneStyle = (tier: LoadHealthTier) => {
  if (tier === 'GREEN') return 'good';
  if (tier === 'YELLOW') return 'warn';
  return 'bad';
};


export type CarrierMini = {
  id: string;
  name?: string | null;
  home_city?: string | null;
  home_state?: string | null;
  equipment?: string | null;
  preferred_lanes?: string | null;

  // ✅ Step 6: carrier score (from carrier_scores)
  score?: number | null;
  grade?: string | null;
};

export type ShipperMini = { id: string; name?: string | null; company?: string | null; company_name?: string | null };

export type CarrierJoin = { id?: string | null; name?: string | null };
export type ShipperJoin = { id?: string | null; name?: string | null; company?: string | null; company_name?: string | null };

export type LoadWithJoins = LoadRow & {
  carriers?: CarrierJoin | CarrierJoin[] | null;
  shippers?: ShipperJoin | ShipperJoin[] | null;
};

export type DocumentRow = {
  id: string;
  name: string;
  type: string;
  bucket: string;
  path: string;
  file_path?: string | null;
  url?: string | null;
  created_at: string;
  notes?: string | null;

  // optional if exists in schema (safe to read when present)
  carrier_id?: string | null;
  load_id?: string | null;
};

export type LoadEventRow = {
  id: string;
  load_id: string;
  user_id: string;
  type: string;
  message: string | null;
  payload: any | null;
  created_at: string;
};

export type MarginFixRow = {
  load_id: string;
  target_margin_pct: number | null;
  broker_rate: number | null;
  total_cost: number | null;
  margin_dollars: number | null;
  margin_pct: number | null;

  target_broker_rate: number | null;
  broker_rate_delta: number | null;

  target_total_cost: number | null;
  cost_delta: number | null;

  suggestion: string | null;
};

// UPDATED to match your schema columns:
export type LoadOfferRow = {
  id: string;
  load_id: string;
  carrier_id: string | null;
  broker_id?: string | null;
  user_id?: string | null;

  offer_rate?: number | null;
  offered_rate?: number | null;
  counter_rate?: number | null;

  offer_status?: string | null;
  status?: string | null;

  expires_at?: string | null;
  created_at: string;
};

// ✅ Supports either of these backends:
// - load_status_events (new engine): from_status/to_status/user_id
// - load_status_history (old): old_status/new_status/changed_by
export type UnifiedStatusRow = {
  id: string;
  load_id: string;
  created_at: string;

  // new engine columns
  from_status?: string | null;
  to_status?: string | null;
  user_id?: string | null;
  note?: string | null;

  // old history columns
  old_status?: string | null;
  new_status?: string | null;
  changed_by?: string | null;
};

// ✅ Step 3: doc flags view row
export type DocFlagsRow = {
  load_id: string;
  has_pod: boolean;
  has_invoice: boolean;
  has_rate_con: boolean;
  has_bol: boolean;
};

/**
 * ✅ PHASE 1 #2D: Carrier compliance snapshot (safe + optional)
 * - Trust score from carrier_trust_score_v1 (if exists)
 * - Docs inferred from documents table (if it has carrier_id column)
 */
export type CarrierCompliance = {
  carrier_id: string;
  score?: number | null;
  grade?: string | null;

  has_w9?: boolean;
  has_insurance?: boolean;
  has_rate_agreement?: boolean;
  has_carrier_packet?: boolean;

  // if schema doesn't support it, we mark "unknown"
  docs_check_supported?: boolean;
  trust_supported?: boolean;
  last_checked_at: string;
};

export type RouteGuardRow = {
  severity: string | null;
  rule: string | null;
  message: string | null;
};


// ✅ PHASE 2: recommended carriers RPC result
export type RecommendedCarrierRow = {
  carrier_id: string;
  carrier_name: string | null;
  score: number | null;
  grade: string | null;
  fit_score: number | null;
  reasons: string[] | null;
};

export const TYPE_LABELS: Record<string, string> = {
  pod: 'POD',
  bol: 'BOL',
  rate_con: 'Rate Con',
  invoice: 'Invoice',
  lumper: 'Lumper',
  detention: 'Detention',
  scale: 'Scale Ticket',
  seal: 'Seal',
  osd: 'OS&D',
  photo: 'Photos',
  w9: 'W-9',
  insurance: 'Insurance / COI',
  rate_agreement: 'Rate Agreement',
  carrier_packet: 'Carrier Packet',
  other: 'Other',
};

// ✅ Carrier upload doc types (broker-standard + compliance basics)
export const CARRIER_UPLOAD_DOC_TYPES: Array<{ label: string; value: string }> = [
  // Tender / Accept
  { label: 'Rate Confirmation', value: 'rate_con' },

  // Pickup
  { label: 'Bill of Lading (BOL)', value: 'bol' },

  // Delivery / Closeout
  { label: 'Proof of Delivery (POD)', value: 'pod' },
  { label: 'Carrier Invoice', value: 'invoice' },

  // Common accessorials / exceptions
  { label: 'Lumper Receipt', value: 'lumper' },
  { label: 'Detention Receipt', value: 'detention' },
  { label: 'Scale Ticket', value: 'scale' },
  { label: 'Seal Record', value: 'seal' },
  { label: 'OS&D Report', value: 'osd' },
  { label: 'Delivery / Condition Photos', value: 'photo' },

  // Compliance (optional but common in broker ops)
  { label: 'W-9', value: 'w9' },
  { label: 'Insurance / COI', value: 'insurance' },
  { label: 'Carrier Packet', value: 'carrier_packet' },
  { label: 'Rate Agreement', value: 'rate_agreement' },

  // Fallback
  { label: 'Other', value: 'other' },
];

export const DOC_TYPE_LABEL: Record<string, string> = CARRIER_UPLOAD_DOC_TYPES.reduce((acc, cur) => {
  acc[cur.value.toLowerCase()] = cur.label;
  return acc;
}, {} as Record<string, string>);

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  posted: 'Posted',
  covered: 'Covered',
  dispatched: 'Dispatched',
  in_transit: 'In Transit',
  delivered: 'Delivered',
  invoiced: 'Invoiced',
  paid: 'Paid',
  cancelled: 'Cancelled',
  open: 'Open',
  booked: 'Booked',
};

export const STATUS_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'draft', label: 'Draft' },
  { key: 'posted', label: 'Posted' },
  { key: 'covered', label: 'Covered' },
  { key: 'dispatched', label: 'Dispatched' },
  { key: 'in_transit', label: 'In Transit' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'invoiced', label: 'Invoiced' },
  { key: 'paid', label: 'Paid' },
  { key: 'cancelled', label: 'Cancelled' },
];

// ✅ Step 3: checklist items (stored in loads.checklist JSONB)
export const CHECK_ITEMS: Array<{ key: string; label: string; hint?: string }> = [
  { key: 'posted', label: 'Posted' },
  { key: 'covered', label: 'Covered' },
  { key: 'dispatched', label: 'Dispatched' },
  { key: 'pod_received', label: 'POD Received', hint: 'Requires POD upload' },
  { key: 'invoice_sent', label: 'Invoice Sent', hint: 'Requires Invoice upload' },
  { key: 'paid', label: 'Paid' },
];

export const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

export function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

export const num = (n: any) => {
  const v = Number(n ?? 0);
  return Number.isFinite(v) ? v : 0;
};

export const money = (n: any) => {
  const v = num(n);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v);
};

export const normalizeStatus = (raw: string | null | undefined) => {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'draft';
  if (s === 'open') return 'posted';
  if (s === 'booked') return 'covered';
  if (s === 'new') return 'draft';
  if (s === 'quoted') return 'draft';
  if (s === 'in transit') return 'in_transit';
  if (s === 'canceled') return 'cancelled';
  return s;
};

export const minutesSince = (ts: string) => {
  const diffMs = Date.now() - new Date(ts).getTime();
  return Math.max(0, Math.floor(diffMs / 60000));
};

export const formatMins = (minutes: number) => {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (hours < 24) return `${hours}h ${rem}m`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return `${days}d ${remH}h`;
};

export const formatWhen = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

export function parseCityState(input: string): { city: string | null; state: string | null } {
  const raw = input.trim();
  if (!raw) return { city: null, state: null };

  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 1) return { city: parts[0] || null, state: null };

  const city = parts[0] || null;
  const state = (parts[1] || '').toUpperCase();
  return { city, state: state || null };
}

export function normalizeDateInput(s: string): string {
  return s.trim();
}

export function isValidYYYYMMDD(s: string): boolean {
  if (!s) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d.getTime());
}

// Offer status helpers (supports your mixed columns)
export const getOfferStatus = (o: LoadOfferRow) => ((o.offer_status ?? o.status ?? 'pending') as string).toLowerCase();
export const getOfferRate = (o: LoadOfferRow) => {
  const r = o.offer_rate ?? o.offered_rate ?? null;
  return r == null ? null : Number(r);
};

/**
 * ✅ PHASE 1: Broker-safe lifecycle transitions
 */
export const canTransition = (fromRaw: string | null | undefined, toRaw: string) => {
  const from = normalizeStatus(fromRaw);
  const to = normalizeStatus(toRaw);

  const allowed: Record<string, string[]> = {
    draft: ['posted', 'cancelled'],
    posted: ['covered', 'cancelled'],
    covered: ['dispatched', 'cancelled'],
    dispatched: ['in_transit', 'cancelled'],
    in_transit: ['delivered', 'cancelled'],
    delivered: ['invoiced'],
    invoiced: ['paid'],
    paid: [],
    cancelled: [],
  };

  return (allowed[from] || []).includes(to);
};

export const nextStatusFrom = (fromRaw: string | null | undefined) => {
  const from = normalizeStatus(fromRaw);
  const order = ['draft', 'posted', 'covered', 'dispatched', 'in_transit', 'delivered', 'invoiced', 'paid'] as const;
  const idx = order.indexOf(from as any);
  if (idx < 0) return 'posted';
  if (idx === order.length - 1) return null;
  return order[idx + 1];
};

// ✅ FIX: allowed event types must match your DB constraint exactly
export const ALLOWED_EVENT_TYPES = new Set(['status', 'assignment', 'lane', 'financials', 'checklist', 'note']);

// ✅ FIX: normalize any event type to a safe allowed value
export const normalizeEventType = (t: string) => {
  const v = String(t || '').trim().toLowerCase();
  return ALLOWED_EVENT_TYPES.has(v) ? v : 'note';
};

// ✅ PHASE 1 #2D helpers: trust + compliance visuals
export const trustTone = (score?: number | null) => {
  const s = Number(score ?? NaN);
  if (!Number.isFinite(s)) return 'neutral' as const;
  if (s >= 85) return 'good' as const;
  if (s >= 65) return 'warn' as const;
  return 'bad' as const;
};

export const boolLabel = (v?: boolean) => (v ? '✅' : '⬜');

export const docTypeMatch = (raw: string) => String(raw || '').trim().toLowerCase();

// Best-effort doc inference (works even if your app used "other" but named files clearly)
export const inferCarrierDocKind = (doc: Pick<DocumentRow, 'type' | 'name'>) => {
  const t = docTypeMatch(doc.type);
  const n = docTypeMatch(doc.name);

  const isW9 = t === 'w9' || n.includes('w9');
  const isInsurance = t === 'insurance' || n.includes('insurance') || n.includes('coi') || n.includes('certificate');
  const isRateAgreement = t === 'rate_agreement' || t === 'rate_agree' || n.includes('rate agreement') || n.includes('carrier agreement');
  const isCarrierPacket = t === 'carrier_packet' || n.includes('carrier packet') || n.includes('packet');

  return { isW9, isInsurance, isRateAgreement, isCarrierPacket };
};

