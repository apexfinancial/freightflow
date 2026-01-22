// app/(tabs)/loads/[id].tsx
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  InteractionManager,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TimelineList } from '../../../components/timeline/TimelineList';
import { useLoadDetails } from '../../../hooks/useLoadDetails';
import { orchestrateLoad } from '../../../lib/loadOrchestrator';
import { emitQueueChanged } from '../../../lib/queueEvents';
import { supabase } from '../../../lib/supabase';


// ✅ prevents infinite spinners if a Supabase call hangs
const withTimeout = async <T,>(promise: Promise<T>, ms = 12000, label = 'request'): Promise<T> => {
  let t: any;
  const timeout = new Promise<never>((_, reject) => {
    t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(t);
  }
};

type LoadRow = {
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

type AlertType = 'LOW_MARGIN' | 'LATE_PICKUP' | 'LATE_DELIVERY';

const TERMINAL_STATUSES = new Set([
  'delivered',
  'completed',
  'cancelled',
  'canceled',
  'void',
]);

const normStatus = (s?: string | null) => (s || '').trim().toUpperCase();

const safeNum = (v: any) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : null;
};

const toDateOnly = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  // normalize to local date start for "past due" checks
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

const todayStart = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};

type LoadHealthTier = 'GREEN' | 'YELLOW' | 'RED';

type LoadHealth = {
  tier: LoadHealthTier;
  score: number; // 0-100 (higher is better)
  reasons: string[];
};

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

const calcLoadHealth = (l: LoadRow, carrierScore?: number | null): LoadHealth => {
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

const healthLabel = (h: LoadHealth) => {
  if (h.tier === 'GREEN') return `Healthy • ${h.score}`;
  if (h.tier === 'YELLOW') return `Watch • ${h.score}`;
  return `High Risk • ${h.score}`;
};

const healthToneStyle = (tier: LoadHealthTier) => {
  if (tier === 'GREEN') return 'good';
  if (tier === 'YELLOW') return 'warn';
  return 'bad';
};


type CarrierMini = {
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

type ShipperMini = { id: string; name?: string | null; company?: string | null; company_name?: string | null };

type CarrierJoin = { id?: string | null; name?: string | null };
type ShipperJoin = { id?: string | null; name?: string | null; company?: string | null; company_name?: string | null };

type LoadWithJoins = LoadRow & {
  carriers?: CarrierJoin | CarrierJoin[] | null;
  shippers?: ShipperJoin | ShipperJoin[] | null;
};

type DocumentRow = {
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

type ContactRow = {
  id: string;
  name: string | null;
  company: string | null;
  phone: string | null;
  email: string | null;
  role_category?: string | null;
  is_primary?: boolean | null;
  after_hours?: boolean | null;
  tags?: string[] | null;
};

type LoadEventRow = {
  id: string;
  load_id: string;
  user_id: string;
  type: string;
  message: string | null;
  payload: any | null;
  created_at: string;
};


type ActionQueueRow = {
  id: string;
  created_at: string;
  organization_id?: string | null;
  org_id?: string | null;
  load_id: string;
  type: string;
  title: string;
  reasons?: string[] | null;
  priority?: number | null;
  due_at?: string | null;
  dedupe_key: string;
  resolved_at?: string | null;
  resolved_by?: string | null;
};


type MarginFixRow = {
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
type LoadOfferRow = {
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
type UnifiedStatusRow = {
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
type DocFlagsRow = {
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
type CarrierCompliance = {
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

type RouteGuardRow = {
  severity: string | null;
  rule: string | null;
  message: string | null;
};


// ✅ PHASE 2: recommended carriers RPC result
type RecommendedCarrierRow = {
  carrier_id: string;
  carrier_name: string | null;
  score: number | null;
  grade: string | null;
  fit_score: number | null;
  reasons: string[] | null;
};

const TYPE_LABELS: Record<string, string> = {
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
const CARRIER_UPLOAD_DOC_TYPES: Array<{ label: string; value: string }> = [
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

const DOC_TYPE_LABEL: Record<string, string> = CARRIER_UPLOAD_DOC_TYPES.reduce((acc, cur) => {
  acc[cur.value.toLowerCase()] = cur.label;
  return acc;
}, {} as Record<string, string>);

const STATUS_LABELS: Record<string, string> = {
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

const STATUS_OPTIONS: Array<{ key: string; label: string }> = [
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
const CHECK_ITEMS: Array<{ key: string; label: string; hint?: string }> = [
  { key: 'posted', label: 'Posted' },
  { key: 'covered', label: 'Covered' },
  { key: 'dispatched', label: 'Dispatched' },
  { key: 'pod_received', label: 'POD Received', hint: 'Requires POD upload' },
  { key: 'invoice_sent', label: 'Invoice Sent', hint: 'Requires Invoice upload' },
  { key: 'paid', label: 'Paid' },
];

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

function one<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

const num = (n: any) => {
  const v = Number(n ?? 0);
  return Number.isFinite(v) ? v : 0;
};

const money = (n: any) => {
  const v = num(n);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v);
};

const normalizeStatus = (raw: string | null | undefined) => {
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

const minutesSince = (ts: string) => {
  const diffMs = Date.now() - new Date(ts).getTime();
  return Math.max(0, Math.floor(diffMs / 60000));
};

const formatMins = (minutes: number) => {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (hours < 24) return `${hours}h ${rem}m`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return `${days}d ${remH}h`;
};

const formatWhen = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

function parseCityState(input: string): { city: string | null; state: string | null } {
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

function normalizeDateInput(s: string): string {
  return s.trim();
}

function isValidYYYYMMDD(s: string): boolean {
  if (!s) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d.getTime());
}

// Offer status helpers (supports your mixed columns)
const getOfferStatus = (o: LoadOfferRow) => ((o.offer_status ?? o.status ?? 'pending') as string).toLowerCase();
const getOfferRate = (o: LoadOfferRow) => {
  const r = o.offer_rate ?? o.offered_rate ?? null;
  return r == null ? null : Number(r);
};

/**
 * ✅ PHASE 1: Broker-safe lifecycle transitions
 */
const canTransition = (fromRaw: string | null | undefined, toRaw: string) => {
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

const nextStatusFrom = (fromRaw: string | null | undefined) => {
  const from = normalizeStatus(fromRaw);
  const order = ['draft', 'posted', 'covered', 'dispatched', 'in_transit', 'delivered', 'invoiced', 'paid'] as const;
  const idx = order.indexOf(from as any);
  if (idx < 0) return 'posted';
  if (idx === order.length - 1) return null;
  return order[idx + 1];
};

// ✅ FIX: allowed event types must match your DB constraint exactly
const ALLOWED_EVENT_TYPES = new Set(['status', 'assignment', 'lane', 'financials', 'checklist', 'note']);

// ✅ FIX: normalize any event type to a safe allowed value
const normalizeEventType = (t: string) => {
  const v = String(t || '').trim().toLowerCase();
  return ALLOWED_EVENT_TYPES.has(v) ? v : 'note';
};

// ✅ PHASE 1 #2D helpers: trust + compliance visuals
const trustTone = (score?: number | null) => {
  const s = Number(score ?? NaN);
  if (!Number.isFinite(s)) return 'neutral' as const;
  if (s >= 85) return 'good' as const;
  if (s >= 65) return 'warn' as const;
  return 'bad' as const;
};

const boolLabel = (v?: boolean) => (v ? '✅' : '⬜');

const docTypeMatch = (raw: string) => String(raw || '').trim().toLowerCase();

// Best-effort doc inference (works even if your app used "other" but named files clearly)
const inferCarrierDocKind = (doc: Pick<DocumentRow, 'type' | 'name'>) => {
  const t = docTypeMatch(doc.type);
  const n = docTypeMatch(doc.name);

  const isW9 = t === 'w9' || n.includes('w9');
  const isInsurance = t === 'insurance' || n.includes('insurance') || n.includes('coi') || n.includes('certificate');
  const isRateAgreement = t === 'rate_agreement' || t === 'rate_agree' || n.includes('rate agreement') || n.includes('carrier agreement');
  const isCarrierPacket = t === 'carrier_packet' || n.includes('carrier packet') || n.includes('packet');

  return { isW9, isInsurance, isRateAgreement, isCarrierPacket };
};


type AppHeaderProps = {
  title: string;
  subtitle?: string | null;
  primaryActionLabel?: string;
  onPrimaryActionPress?: () => void;
  complianceSummary?: { missing: string[]; missingCount: number } | null;
};
const AppHeader = ({ title, subtitle, primaryActionLabel, onPrimaryActionPress, complianceSummary }: AppHeaderProps) => {
  // ===============================
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8 }}>
      

        {complianceSummary && (
          <View style={{ marginTop: 12, backgroundColor: "#F9FAFB", borderWidth: 1, borderColor: "#E5E7EB", borderRadius: 12, padding: 12 }}>
            <Text style={{ fontWeight: "800", color: "#111827" }}>Carrier Compliance</Text>
            {complianceSummary.missingCount === 0 ? (
              <Text style={{ marginTop: 6, color: "#065F46", fontWeight: "700" }}>✅ Carrier is compliant</Text>
            ) : (
              <>
                <Text style={{ marginTop: 6, color: "#92400E", fontWeight: "700" }}>
                  ⚠️ {complianceSummary.missingCount} item{complianceSummary.missingCount === 1 ? "" : "s"} missing
                </Text>
                <Text style={{ marginTop: 6, color: "#92400E" }}>
                  {complianceSummary.missing.join(", ")}
                </Text>
              </>
            )}
          </View>
        )}
<View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: '#111827' }} numberOfLines={1}>
            {title}
          </Text>
          {!!subtitle && (
            <Text style={{ marginTop: 2, fontSize: 12, color: '#6e6e73' }} numberOfLines={1}>
              {subtitle}
            </Text>
          )}
        </View>

        {!!primaryActionLabel && (
          <TouchableOpacity
            onPress={onPrimaryActionPress}
            style={{
              borderWidth: 1,
              borderColor: '#e5e5ea',
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 999,
              backgroundColor: '#fff',
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '800', color: '#111827' }}>{primaryActionLabel}</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
};


function buildCarrierComplianceFlags(flags: {
  insurance_valid?: boolean | null;
  has_w9?: boolean | null;
  has_rate_agreement?: boolean | null;
  has_insurance_doc?: boolean | null;
}) {
  const missing: string[] = [];
  if (!flags.insurance_valid) missing.push("Insurance Expired/Invalid");
  if (!flags.has_w9) missing.push("W-9");
  if (!flags.has_rate_agreement) missing.push("Rate Agreement");
  if (!flags.has_insurance_doc) missing.push("Insurance Certificate");
  return { missing, missingCount: missing.length };
}

export default function LoadDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const rawId = useMemo(() => (id ? String(id) : ''), [id]);

  const [riskLogging, setRiskLogging] = useState(false);
  
  

  // ✅ Phase 11 Step 1: Generate AI Memory (Load Brief) automatically after meaningful changes.
  // Fire-and-forget; never block UI flows.
  const triggerAiBrief = async (reason: string) => {
    try {
      if (!load?.id) return;
      const { data, error } = await supabase.functions.invoke('ff_ai_load_brief', {
        body: { load_id: load.id, mode: 'summary', reason },
      });
      if (error) {
        console.warn('[AI] ff_ai_load_brief error', error);
        return;
      }
      // Bump token so TimelineList refetches and renders the ai_summary event that the function writes.
      setTimelineRefreshToken((v) => v + 1);
      return data;
    } catch (e: any) {
      console.warn('[AI] ff_ai_load_brief failed', e?.message || e);
    }
  };
  const testAiBrief = async () => {
    try {
      if (!load?.id) {
        Alert.alert('Missing load', 'No load id available yet.');
        return;
      }
      console.log('Testing ff_ai_load_brief with load_id:', load.id);
      const data = await triggerAiBrief('manual_test');
      Alert.alert(
        'AI Summary',
        'AI Load Brief generated and stored to Timeline.\n\nOpen Timeline to view it.'
      );
      console.log('AI Function response:', JSON.stringify({ data }, null, 2));
    } catch (e: any) {
      console.error('testAiBrief failed:', e?.message || e);
      Alert.alert('AI Error', e?.message || 'Failed to generate AI brief.');
    }
  };


  const [carrierComplianceSummary, setCarrierComplianceSummary] = useState<{ missing: string[]; missingCount: number } | null>(null);
  const lastLowMarginLoggedRef = useRef<string | null>(null);

  const [marginFix, setMarginFix] = useState<MarginFixRow | null>(null);
  const [marginFixLoading, setMarginFixLoading] = useState(false);

  const [load, setLoad] = useState<LoadRow | null>(null);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [carriers, setCarriers] = useState<CarrierMini[]>([]);

  // ✅ Carrier upload doc picker
  const [showDocTypePicker, setShowDocTypePicker] = useState(false);
  

// --- Doc picker UX guards ---
const openDocTypePicker = React.useCallback(() => {
  // Prevent the same tap that opened the modal from also immediately hitting the backdrop.
  requestAnimationFrame(() => setShowDocTypePicker(true));
}, []);

const runDocPickAfterModalClose = React.useCallback((docType: any) => {
  // Close modal first; iOS can fail to present the system picker over an active Modal.
  setShowDocTypePicker(false);
  // Give RN a beat to unmount the modal before opening DocumentPicker
  setTimeout(() => {
    try {
      // uploadDocumentForLoad exists in this screen
      // @ts-ignore
      void uploadDocumentForLoad({ loadId: rawId, docType });
    } catch (e) {
      console.log('[Docs] pick launch failed', e);
    }
  }, 220);
}, [
  // @ts-ignore
  uploadDocumentForLoad,
]);
const docPickerLockRef = useRef(false);

  const [selectedDocType, setSelectedDocType] = useState<string | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [shippers, setShippers] = useState<ShipperMini[]>([]);

  const [events, setEvents] = useState<LoadEventRow[]>([]);
  const [eventsLoading, setEventsLoading] = useState(true);


  // ✅ Phase 11 Step 4: Action Queue (Next Actions)
  const [actions, setActions] = useState<ActionQueueRow[]>([]);
  const [actionsLoading, setActionsLoading] = useState(false);


  const [offers, setOffers] = useState<LoadOfferRow[]>([]);
  const [offersLoading, setOffersLoading] = useState(true);

  const [selectedCarrierIds, setSelectedCarrierIds] = useState<Record<string, boolean>>({});
  const [blastMessage, setBlastMessage] = useState('Are you available for this load?');

  const [loading, setLoading] = useState(true);
  const [docsLoading, setDocsLoading] = useState(true);

  const [savingStatus, setSavingStatus] = useState(false);
  const statusLockRef = useRef(false);

  const [savingAssign, setSavingAssign] = useState(false);

  const [editingLane, setEditingLane] = useState(false);
  const [savingLane, setSavingLane] = useState(false);
  const [editOrigin, setEditOrigin] = useState('');
  const [editDestination, setEditDestination] = useState('');

  const [editingFin, setEditingFin] = useState(false);
  const [savingFin, setSavingFin] = useState(false);
  const [editBrokerRate, setEditBrokerRate] = useState('0');
  const [editCarrierRate, setEditCarrierRate] = useState('0');
  const [editFuelCost, setEditFuelCost] = useState('0');
  const [editAccessorials, setEditAccessorials] = useState('0');
  const [editPickupDate, setEditPickupDate] = useState('');
  const [editDeliveryDate, setEditDeliveryDate] = useState('');

  const [showBreakdown, setShowBreakdown] = useState(false);

  // Accept offer state
  const [acceptingOfferId, setAcceptingOfferId] = useState<string | null>(null);

  // Keep userId handy for inserts/updates
  const [userId, setUserId] = useState<string | null>(null);


  // ✅ Role context (used for UI gating + scoped queries)
  const [role, setRole] = useState<'broker' | 'carrier' | 'shipper' | string | null>(null);
  const [actorCarrierId, setActorCarrierId] = useState<string | null>(null); // carriers.id for current user
  const [actorShipperId, setActorShipperId] = useState<string | null>(null); // shippers.id for current user

  const isBroker = role === 'broker';
  const isCarrier = role === 'carrier';
  const isShipper = role === 'shipper';

  // Permissions per your rules
  const canUploadDocs = isBroker || isCarrier; // shippers view-only

  // ✅ Step 5: centralize load-detail data logic into a hook (keeps UI unchanged)
  const {
    fetchLoad,
    fetchDocs,
    fetchEvents,
    fetchStatusHistory,
    uploadDocumentForLoad,
  } = useLoadDetails(({
    supabase,
    rawId,
    isUuid,
    role,
    actorCarrierId,
    actorShipperId,
    canUploadDocs,
    isCarrier,
    isBroker,
    isShipper,
    // state + setters
    setLoad,
    setCarriers,
    setShippers,
    setDocuments,
    setLoading,
    setDocsLoading,
    setUploadingDoc,
    setEvents,
    setEventsLoading,
    // callbacks from this screen
    fetchDocFlags: (id: string) => fetchDocFlags(id),
  } as any));
  const canEditShipperFields = isBroker || isShipper; // carriers cannot edit shipper notes/instructions
  const canPostTracking = isBroker || isCarrier; // carriers post tracking updates (events only)
  // ✅ Step 3 state: doc flags + checklist saving
  const [docFlags, setDocFlags] = useState<DocFlagsRow | null>(null);
  const [showNextWhy, setShowNextWhy] = useState(false); // ✅ Step 3: explain 'Next Best Action'

  // ✅ STEP 7B: Org Contacts (Address Book) state
  type OrgContactRow = {
    id: string;
    name: string | null;
    company: string | null;
    phone: string | null;
    email: string | null;
    // Optional fields if you extend contacts schema later
    role_category?: string | null;
    after_hours?: boolean | null;
  };

  const fetchActionsForLoad = useCallback(
    async (loadId: string) => {
      setActionsLoading(true);
      try {
        const { data, error } = await supabase
          .from('action_queue')
          .select('id, created_at, load_id, type, title, reasons, priority, due_at, dedupe_key, resolved_at, resolved_by')
          .eq('load_id', loadId)
          .is('resolved_at', null)
          .order('priority', { ascending: true })
          .order('created_at', { ascending: false });

        if (error) throw error;
        setActions((data as any) ?? []);
      } catch (e: any) {
        console.warn('[ActionQueue] fetch failed', e?.message || e);
      } finally {
        setActionsLoading(false);
      }
    },
    [],
  );

  const resolveAction = useCallback(async (id: string) => {
    try {
      // Preferred: RPC (if you added it). If not present, fall back to direct update.
      const rpc = await supabase.rpc('resolve_action_queue_item', { p_id: id } as any);
      if (rpc?.error) {
        // Fallback: direct update (RLS must allow update within org)
        const { error } = await supabase.from('action_queue').update({ resolved_at: new Date().toISOString() }).eq('id', id);
        if (error) throw error;
      }
      setActions((prev) => prev.filter((a) => a.id !== id));
      // Keep Queue tab badge in sync immediately
      emitQueueChanged();
    } catch (e: any) {
      console.warn('[ActionQueue] resolve failed', e?.message || e);
      Alert.alert('Resolve failed', e?.message || 'Could not resolve action.');
    }
  }, []);


  const testAiActions = async () => {
  try {
    if (!load?.id) {
      Alert.alert('Missing load', 'No load id available yet.');
      return;
    }

    console.log('[AI] generate actions start', { loadId: load.id });

    const res = await supabase.functions.invoke('ff_ai_actions_for_load', {
      body: { load_id: load.id },
    });

    // IMPORTANT: dump the whole response object
    console.log('[AI] invoke raw response', JSON.stringify(res, null, 2));

    const { data, error } = res as any;

    if (error) {
      // Supabase often includes useful context here
      console.warn('[AI] function error keys', Object.keys(error));
      console.warn('[AI] function error full', JSON.stringify(error, Object.getOwnPropertyNames(error), 2));
      Alert.alert('AI Error', (error as any)?.message ?? 'Edge Function failed (non-2xx). Check logs.');
      return;
    }

    const parsed = typeof data === 'string' ? (() => { try { return JSON.parse(data); } catch { return null; } })() : data;
    console.log('[AI] generate actions result', JSON.stringify(parsed ?? data, null, 2));

    // Refresh the visible list immediately
    if (load?.id) fetchActionsForLoad(load.id);
    emitQueueChanged();

    const created = (parsed as any)?.created;
    const skipped = (parsed as any)?.skipped;
    Alert.alert(
      'AI Actions',
      typeof created === 'number'
        ? `Generated actions. Created: ${created}  Skipped (deduped): ${typeof skipped === 'number' ? skipped : 0}`
        : 'Generated actions. Check Next Actions card.',
    );
  } catch (e: any) {
    console.error('testAiActions failed:', e?.message || e);
    Alert.alert('AI Error', e?.message || 'Failed to generate AI actions.');
  }
};


  // ✅ PHASE 7C: role-based + after-hours priority helpers (no is_primary)
  const isAfterHoursLocalNow = (opts?: { startHour?: number; endHour?: number; weekendDays?: number[] }) => {
    const startHour = opts?.startHour ?? 8;
    const endHour = opts?.endHour ?? 18;
    const weekendDays = opts?.weekendDays ?? [0, 6]; // Sun, Sat

    const now = new Date();
    const day = now.getDay();
    const hour = now.getHours();

    const isWeekend = weekendDays.includes(day);
    const isOutsideHours = hour < startHour || hour >= endHour;

    return isWeekend || isOutsideHours;
  };

  const ROLE_PRIORITY = ['dispatch', 'operations', 'management', 'safety', 'claims', 'billing', 'other'] as const;

  const roleScore = (rc?: string | null) => {
    if (!rc) return 999;
    const v = String(rc).toLowerCase();
    const idx = ROLE_PRIORITY.findIndex((x) => x === v);
    return idx === -1 ? 999 : idx;
  };

  const sortKeyContacts = (contacts: OrgContactRow[], preferAfterHours: boolean) => {
    const afterHoursScore = (c: OrgContactRow) => (c.after_hours ? 0 : 1);

    return [...contacts].sort((a, b) => {
      // 1) After-hours bump (only when we are currently after hours)
      if (preferAfterHours) {
        const ah = afterHoursScore(a) - afterHoursScore(b);
        if (ah !== 0) return ah;
      }

      // 2) Role category priority
      const r = roleScore(a.role_category) - roleScore(b.role_category);
      if (r !== 0) return r;

      // 3) Completeness (phone/email)
      const aHas = (a.phone ? 1 : 0) + (a.email ? 1 : 0);
      const bHas = (b.phone ? 1 : 0) + (b.email ? 1 : 0);
      if (aHas != bHas) return bHas - aHas;

      // 4) Stable fallback
      const an = (a.name ?? '').toLowerCase();
      const bn = (b.name ?? '').toLowerCase();
      if (an !== bn) return an.localeCompare(bn);

      return String(a.id).localeCompare(String(b.id));
    });
  };

  const isKeyContact = (c: OrgContactRow) => {
    const rc = (c.role_category || '').toLowerCase();
    return rc === 'dispatch' || rc === 'billing' || c.after_hours === true;
  };

  const [orgContacts, setOrgContacts] = useState<OrgContactRow[]>([]);
  const [orgContactsLoading, setOrgContactsLoading] = useState(false);

  const fetchOrgContacts = useCallback(async () => {
    if (orgContactsLoading) return;
    setOrgContactsLoading(true);
    try {
      // RLS already scopes to current_org_id(); we can just read the org address book.
      const { data, error } = await supabase
        .from('contacts')
        .select('id, name, company, phone, email, role_category, after_hours, created_at')
        .order('created_at', { ascending: false })
        .limit(25);

      if (error) throw error;
      setOrgContacts((data ?? []) as OrgContactRow[]);
    } catch (e) {
      console.warn('fetchOrgContacts error', e);
    } finally {
      setOrgContactsLoading(false);
    }
  }, [orgContactsLoading]);

  // ✅ PHASE 7C: computed key contacts (role priority + after-hours routing)
  const isAfterHours = isAfterHoursLocalNow();

  const keyContacts = useMemo(() => orgContacts.filter(isKeyContact), [orgContacts]);

  const sortedKeyContacts = useMemo(() => sortKeyContacts(keyContacts, isAfterHours), [keyContacts, isAfterHours]);

  const topKeyContact = sortedKeyContacts[0] ?? null;

  // ✅ PHASE 7C: primary contact fallback (if no key contacts exist)
  const primaryContact = useMemo(() => {
    if (topKeyContact) return { source: 'key' as const, contact: topKeyContact };

    const afterHoursCandidate =
      isAfterHours ? orgContacts.find((c) => !!c.after_hours && (!!c.phone || !!c.email)) ?? null : null;

    const anyCandidate = afterHoursCandidate ?? orgContacts.find((c) => !!c.phone || !!c.email) ?? null;

    return anyCandidate ? { source: 'org' as const, contact: anyCandidate } : null;
  }, [topKeyContact, isAfterHours, orgContacts]);

  // ✅ PHASE 7C STEP 4: escalation contact (used for guardrails & alerts)
  const escalationContact = primaryContact?.contact ?? null;

  const openContactOptions = useCallback((c: OrgContactRow) => {
    if (!c) return;
    const name = (c.name || c.email || c.phone || 'Contact').toString();
    const buttons: any[] = [];

    const phone = (c.phone || '').toString().trim();
    const email = (c.email || '').toString().trim();

    if (phone) {
      buttons.push({
        text: 'Call',
        onPress: async () => {
          try {
            await Linking.openURL(`tel:${phone}`);
          } catch {
            Alert.alert('Unable to call', 'Your device could not start a phone call.');
          }
        },
      });
      buttons.push({
        text: 'Text',
        onPress: async () => {
          try {
            await Linking.openURL(`sms:${phone}`);
          } catch {
            Alert.alert('Unable to text', 'Your device could not start a text message.');
          }
        },
      });
    }

    if (email) {
      buttons.push({
        text: 'Email',
        onPress: async () => {
          try {
            await Linking.openURL(`mailto:${email}`);
          } catch {
            Alert.alert('Unable to email', 'Your device could not start an email.');
          }
        },
      });
    }

    if (buttons.length === 0) {
      Alert.alert('No contact methods', 'This contact is missing a phone number and email.');
      return;
    }

    buttons.push({ text: 'Cancel', style: 'cancel' });

    Alert.alert('Contact', name, buttons, { cancelable: true });
  }, []);



  const [flagsLoading, setFlagsLoading] = useState(false);
  const [savingChecklist, setSavingChecklist] = useState(false);

  // ✅ Orchestrator (single source of truth for blockers + next actions)
  // NOTE: This must be a top-level hook (never inside conditionals) to satisfy Rules of Hooks.
  const orchestration = useMemo(() => {
    if (!load) return null;
    return orchestrateLoad({
      load: {
        id: load.id,
        status: load.status ?? null,
        carrier_id: load.carrier_id ?? null,
        shipper_id: load.shipper_id ?? null,
        tracking_enabled: (load as any).tracking_enabled ?? null,
        delivered_at: load.delivered_at ?? null,
        invoiced_at: load.invoiced_at ?? null,
        paid_at: load.paid_at ?? null,
      },
      docFlags: docFlags ?? null,
      role: isBroker ? 'broker' : isCarrier ? 'carrier' : 'shipper',
    });
  }, [load, docFlags, isBroker, isCarrier]);


  // =========================
  // Step 1: Hard-blocked Closeout Actions (no regressions)
  // =========================
  type CloseoutAction = 'deliver' | 'invoice' | 'pay';
  type ActionGate = { allowed: true } | { allowed: false; reason: string };

  const gateCloseoutAction = (action: CloseoutAction): ActionGate => {
    const has_pod = !!(docFlags as any)?.has_pod;
    const has_ratecon = !!(docFlags as any)?.has_rate_con;
    const has_invoice = !!(docFlags as any)?.has_invoice;

    if (action === 'deliver' && !has_pod) {
      return { allowed: false, reason: 'POD is required before marking Delivered.' };
    }
    if (action === 'invoice' && !has_ratecon) {
      return { allowed: false, reason: 'Rate Confirmation is required before invoicing.' };
    }
    if (action === 'pay' && (!has_invoice || !has_pod)) {
      return { allowed: false, reason: 'Invoice and POD are required before paying carrier.' };
    }
    return { allowed: true };
  };

  const runCloseoutAction = async (action: CloseoutAction) => {
    if (!load) return;

    const gate = gateCloseoutAction(action);
    if (!gate.allowed) {
      Alert.alert('Action blocked', gate.reason);
      return;
    }

    // Map actions to your existing lifecycle statuses
    const nextStatus =
      action === 'deliver' ? 'delivered' : action === 'invoice' ? 'invoiced' : 'paid';

    await updateStatus(nextStatus);
  };


  // ================================
  // Step 2: "Next Best Action" (non-blocking guidance)
  // ================================
  type NextActionKey =
    | 'upload_pod'
    | 'mark_delivered'
    | 'upload_ratecon'
    | 'upload_invoice'
    | 'invoice_shipper'
    | 'pay_carrier'
    | null;

  type NextAction = {
    key: NextActionKey;
    title: string;
    cta: string;
    reason: string;
    details?: string[];
    disabled?: boolean;
    disabledReason?: string;
  };

  const getNextBestAction = (): NextAction | null => {
    if (!load) return null;

    const status = normalizeStatus(load.status);
    const hasPod = !!(docFlags as any)?.has_pod;
    const hasRateCon = !!(docFlags as any)?.has_rate_con;
    const hasInvoice = !!(docFlags as any)?.has_invoice;

    // 1) Delivered but missing POD
    if (status === 'delivered' && !hasPod) {
      return {
        key: 'upload_pod',
        title: 'Upload POD',
        cta: 'Upload POD',
        reason: 'Delivery is complete but POD is missing.',
        details: [
          'Status is Delivered.',
          'POD document flag is missing.',
          'Upload POD to unblock closeout actions.',
        ],
      };
    }

    // 2) POD uploaded and not marked delivered (or later)
    if (hasPod && !['delivered', 'invoiced', 'paid'].includes(status)) {
      const gate = gateCloseoutAction('deliver');
      return gate.allowed
        ? {
            key: 'mark_delivered',
            title: 'Mark Delivered',
            cta: 'Mark Delivered',
            reason: 'POD uploaded — ready to mark Delivered.',
            details: [
              'POD is on file.',
              'Load is not marked Delivered yet.',
              'Mark Delivered to unlock invoicing.',
            ],
          }
        : {
            key: 'mark_delivered',
            title: 'Mark Delivered',
            cta: 'Mark Delivered',
            reason: 'Ready when requirements are met.',
            disabled: true,
            disabledReason: gate.reason,
          };
    }

    // 3) Paperwork-first: suggest Rate Con as soon as load is moving (covered+)
    if (!hasRateCon && ['covered', 'dispatched', 'in_transit', 'delivered', 'invoiced', 'paid'].includes(status)) {
      return {
        key: 'upload_ratecon',
        title: 'Upload Rate Confirmation',
        cta: 'Upload Rate Con',
        reason: 'Rate Confirmation is missing — add it now to stay ahead of invoicing and closeout.',
        details: [
          'Rate Confirmation is missing.',
          'Load is already moving through lifecycle.',
          'Upload Rate Con to stay ahead of invoicing.',
        ],
      };
    }

    // 4) Ready to invoice shipper
    if (status === 'delivered' && hasRateCon) {
      const gate = gateCloseoutAction('invoice');
      return gate.allowed
        ? {
            key: 'invoice_shipper',
            title: 'Invoice Shipper',
            cta: 'Invoice Shipper',
            reason: 'Delivery confirmed and Rate Con on file.',
            details: [
              'Delivery is confirmed and Rate Con is on file.',
              'Invoice action passes closeout gates.',
              'Invoicing advances the closeout workflow.',
            ],
          }
        : {
            key: 'invoice_shipper',
            title: 'Invoice Shipper',
            cta: 'Invoice Shipper',
            reason: 'Ready when requirements are met.',
            disabled: true,
            disabledReason: gate.reason,
          };
    }

    
    // 4b) Invoiced but missing carrier invoice document
    if (status === 'invoiced' && !hasInvoice) {
      return {
        key: 'upload_invoice',
        title: 'Upload Carrier Invoice',
        cta: 'Upload Invoice',
        reason: 'Carrier invoice is missing — upload it to proceed to payment.',
        details: [
          'Status is Invoiced but invoice file is missing.',
          'Upload Invoice for a complete audit trail.',
          'Required before paying carrier.',
        ],
      };
    }

// 5) Ready to pay carrier
    if (status === 'invoiced' && hasInvoice && hasPod) {
      const gate = gateCloseoutAction('pay');
      return gate.allowed
        ? {
            key: 'pay_carrier',
            title: 'Pay Carrier',
            cta: 'Pay Carrier',
            reason: 'Invoice and POD received.',
            details: [
              'Invoice and POD are on file.',
              'Pay action passes closeout gates.',
              'Completes closeout.',
            ],
          }
        : {
            key: 'pay_carrier',
            title: 'Pay Carrier',
            cta: 'Pay Carrier',
            reason: 'Ready when requirements are met.',
            disabled: true,
            disabledReason: gate.reason,
          };
    }

    return null;
  };

  const runNextBestAction = async (action: NextActionKey) => {
    if (!action || !load) return;

    // ✅ Step 3: audit log the recommended action click (safe, optional)
    try {
      logEvent('next_action', `Next action clicked: ${action}`, {
        action,
        status: normalizeStatus(load.status),
        has_pod: !!docFlags?.has_pod,
        has_rate_con: !!docFlags?.has_rate_con,
        has_invoice: !!docFlags?.has_invoice,
      });
    } catch {}

    if (!action || !load) return;

    switch (action) {
      case 'upload_pod':
        setSelectedDocType('pod');
        openDocTypePicker();
        return;
      case 'upload_ratecon':
        setSelectedDocType('rate_con');
        openDocTypePicker();
        return;
      case 'upload_invoice':
        setSelectedDocType('invoice');
        openDocTypePicker();
        return;
      case 'mark_delivered': {
        const gate = gateCloseoutAction('deliver');
        if (!gate.allowed) {
          Alert.alert('Action blocked', gate.reason);
          return;
        }
        await runCloseoutAction('deliver');
        return;
      }
      case 'invoice_shipper': {
        const gate = gateCloseoutAction('invoice');
        if (!gate.allowed) {
          Alert.alert('Action blocked', gate.reason);
          return;
        }
        await runCloseoutAction('invoice');
        return;
      }
      case 'pay_carrier': {
        const gate = gateCloseoutAction('pay');
        if (!gate.allowed) {
          Alert.alert('Action blocked', gate.reason);
          return;
        }
        await runCloseoutAction('pay');
        return;
      }
      default:
        return;
    }
  };

  const deliverGate = gateCloseoutAction('deliver');
  const invoiceGate = gateCloseoutAction('invoice');
  const payGate = gateCloseoutAction('pay');


  // ✅ PHASE 1: Unified status history state
  const [statusHistory, setStatusHistory] = useState<UnifiedStatusRow[]>([]);
  const [timelineRefreshToken, setTimelineRefreshToken] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);

  // ✅ PHASE 1 #2D: compliance cache
  const [carrierComplianceCache, setCarrierComplianceCache] = useState<Record<string, CarrierCompliance>>({});
  const [complianceLoading, setComplianceLoading] = useState<Record<string, boolean>>({});

  // ✅ PHASE 2: auto-match recommendations state
  const [recommended, setRecommended] = useState<RecommendedCarrierRow[]>([]);
  const [recLoading, setRecLoading] = useState(false);
  const [recHint, setRecHint] = useState<string | null>(null);

  // ✅ Step 3B.4: risk gate state
  const [risk, setRisk] = useState<any | null>(null);
  const [riskLoading, setRiskLoading] = useState(false);
  const [riskAck, setRiskAck] = useState(false);
  const [guardAck, setGuardAck] = useState(false);


  // ✅ Route Guards (server-evaluated)
  const [routeGuardsByCarrier, setRouteGuardsByCarrier] = useState<Record<string, RouteGuardRow[]>>({});
  const [routeGuardsLoading, setRouteGuardsLoading] = useState<Record<string, boolean>>({});

const fetchRouteGuardsForCarrier = async (carrierId: string) => {
    if (!load?.id) return;
    if (!carrierId) return;
    if (routeGuardsLoading[carrierId]) return;

    setRouteGuardsLoading((p) => ({ ...p, [carrierId]: true }));
    try {
      const { data, error } = await supabase.rpc('evaluate_route_guards', {
        p_load_id: load.id,
        p_carrier_id: carrierId,
      });

      if (error) {
        console.warn('evaluate_route_guards error:', error);
        return;
      }

      if (Array.isArray(data)) {
        setRouteGuardsByCarrier((prev) => ({ ...prev, [carrierId]: data as RouteGuardRow[] }));
      }
    } finally {
      setRouteGuardsLoading((p) => ({ ...p, [carrierId]: false }));
    }
  };




  const shipperLabel = (s: ShipperMini | null | undefined) => s?.name || s?.company || s?.company_name || '—';

  const hydrateLaneFromLoad = (l: LoadRow) => {
    const origin = `${l.origin_city ?? ''}${l.origin_state ? `, ${l.origin_state}` : ''}`.trim();
    const dest = `${l.destination_city ?? ''}${l.destination_state ? `, ${l.destination_state}` : ''}`.trim();
    setEditOrigin(origin);
    setEditDestination(dest);
  };

  const hydrateFinancialsFromLoad = (l: LoadRow) => {
    setEditBrokerRate(String(l.broker_rate ?? 0));
    setEditCarrierRate(String(l.carrier_rate ?? 0));
    setEditFuelCost(String(l.fuel_cost ?? 0));
    setEditAccessorials(String(l.accessorials ?? 0));
    setEditPickupDate(l.pickup_date ?? '');
    setEditDeliveryDate(l.delivery_date ?? '');
  };

    const fetchMarginFix = async (loadId: string) => {
  if (!loadId || !isUuid(loadId)) return;

  setMarginFixLoading(true);
  try {
    const { data, error } = await supabase
      .rpc('recommend_margin_fix', { p_load_id: loadId, p_target_margin_pct: 10 })
      .maybeSingle();

    if (error) {
      console.warn('recommend_margin_fix error:', error);
      setMarginFix(null);
      return;
    }

    setMarginFix((data as any) ?? null);
  } finally {
    setMarginFixLoading(false);
  }
};


  // ✅ Step 4.2 — log low margin into margin_events (deduped per load)
  const logLowMarginEvent = async (loadId: string, marginPctNow: number, targetPct: number) => {
    if (!loadId) return;
    if (lastLowMarginLoggedRef.current === loadId) return;
    if (riskLogging) return;

    setRiskLogging(true);
    try {
      const message = `Margin dropped to ${marginPctNow.toFixed(1)}% (target ${targetPct}%)`;

      const { error } = await supabase.from('margin_events').insert({
        load_id: loadId,
        event_type: 'low_margin',
        message,
      });

      if (!error) {
        lastLowMarginLoggedRef.current = loadId;
      } else {
        console.warn('margin_events insert error:', error);
      }
    } finally {
      setRiskLogging(false);
    }
  };

  const fetchOffers = async (loadId: string) => {
    setOffersLoading(true);

    try {
      const query = supabase
        .from('load_offers')
        .select(
          'id,load_id,carrier_id,broker_id,user_id,status,offer_status,offer_rate,offered_rate,counter_rate,expires_at,created_at'
        )
        .eq('load_id', loadId)
        .order('created_at', { ascending: false });

      const res = (await withTimeout(query as any, 12000, 'load_offers')) as any;
      const { data, error } = res;

      if (error) {
        console.error('Error loading load_offers', error);
        setOffers([]);
        return;
      }

      setOffers((data as any) || []);
    } catch (e) {
      console.error('load_offers exception:', e);
      setOffers([]);
    } finally {
      setOffersLoading(false);
    }
  };

  // ✅ logEvent strictly uses allowed types to satisfy constraints
  const logEvent = async (type: string, message: string, payload?: any) => {
    if (!load) return;

    const safeType = normalizeEventType(type);

    try {
      const { error } = await supabase.from('load_events').insert({
        load_id: load.id,
        type: safeType,
        message,
        payload: payload ?? null,
      });

      if (error) {
        console.error('logEvent error:', error, { requestedType: type, safeType });
        return;
      }

      fetchEvents(load.id);
    } catch (e) {
      console.error('logEvent exception:', e);
    }
  try {
    if (load?.id) {
      await supabase.rpc('ff_timeline_add_event', {
        p_entity_type: 'load',
        p_entity_id: load.id,
        p_load_id: load.id,
        p_event_type: String(type || 'note'),
        p_title: message,
        p_body: null,
        p_metadata: payload ?? {},
        p_is_private: true,
        p_is_pinned: false,
      });
    }
  } catch (e) {
    console.warn('logEvent timeline write failed', e);
  }

};

  /**
   * ✅ PHASE 1: Fetch status history from whichever table you have
   * Tries:
   *  1) load_status_events (new engine)
   *  2) load_status_history (older)
   */
    // ✅ Step 3: fetch doc flags from view (safe if view missing)
  const fetchDocFlags = async (loadId: string) => {
    setFlagsLoading(true);

    const { data, error } = await supabase
      .from('load_doc_flags')
      .select('load_id, has_pod, has_invoice, has_rate_con, has_bol')
      .eq('load_id', loadId)
      .maybeSingle();

    // If view fails OR returns no row, treat as NO DOCS (block lifecycle)
    if (error || !data) {
      setDocFlags({
        load_id: loadId,
        has_pod: false,
        has_invoice: false,
        has_rate_con: false,
        has_bol: false,
      });
      setFlagsLoading(false);
      return;
    }

      setDocFlags(data as any);
  setFlagsLoading(false);
};

// ✅ Step 3B.4: fetch risk flags (safe if view missing)
const fetchRisk = async (loadId: string) => {
  setRiskLoading(true);
  try {
    const { data, error } = await supabase
      .from('load_risk_flags')
      .select('*')
      .eq('load_id', loadId)
      .maybeSingle();

    if (error || !data) {
      setRisk(null);
      return;
    }

    setRisk(data as any);
  } finally {
    setRiskLoading(false);
  }
};

// ✅ Step 3: gating for statuses
const canSetStatus = (targetRaw: string) => {

    const t = normalizeStatus(targetRaw);

    // If doc flags unavailable, BLOCK gated statuses
    if (!docFlags) {
      if (['delivered', 'invoiced', 'paid'].includes(t)) {
        return {
          ok: false as const,
          reason: 'Required documents have not been verified yet.',
        };
      }
      return { ok: true as const };
    }

    if (t === 'delivered' && !docFlags.has_pod) {
      return { ok: false as const, reason: 'Upload a POD before marking Delivered.' };
    }

    if (t === 'invoiced' && !docFlags.has_invoice) {
      return { ok: false as const, reason: 'Upload an Invoice before marking Invoiced.' };
    }

    if (t === 'paid' && !docFlags.has_invoice) {
      return { ok: false as const, reason: 'Invoice required before marking Paid.' };
    }

    return { ok: true as const };
  };

  /**
   * ✅ PHASE 1 #2D: fetch carrier compliance (safe fallbacks)
   * - Trust score: carrier_trust_score_v1 (if exists)
   * - Docs: documents where carrier_id=... (if column exists)
   */
  const fetchCarrierCompliance = async (carrierId: string) => {
    if (!carrierId) return;
    if (!isUuid(carrierId)) return;

    // avoid duplicate in-flight loads
    if (complianceLoading[carrierId]) return;

    setComplianceLoading((p) => ({ ...p, [carrierId]: true }));

    const nowIso = new Date().toISOString();

    const base: CarrierCompliance = {
      carrier_id: carrierId,
      score: null,
      grade: null,
      has_w9: undefined,
      has_insurance: undefined,
      has_rate_agreement: undefined,
      has_carrier_packet: undefined,
      trust_supported: false,
      docs_check_supported: false,
      last_checked_at: nowIso,
    };


    try {
      // 1) Trust score view (optional)
      try {
        const trustRes = await supabase
          .from('carrier_trust_score_v1')
          .select('carrier_id, score, grade')
          .eq('carrier_id', carrierId)
          .maybeSingle();

        if (!trustRes.error && trustRes.data) {
          base.score = (trustRes.data as any).score ?? null;
          base.grade = (trustRes.data as any).grade ?? null;
          base.trust_supported = true;
        } else {
          base.trust_supported = false;
        }
      } catch (e) {
        base.trust_supported = false;
      }

      // 2) Docs inference (optional; requires documents.carrier_id)
      try {
        const docsRes = await supabase
          .from('documents')
          .select('id, type, name, created_at, carrier_id')
          // @ts-ignore - carrier_id may not exist; we handle errors safely
          .eq('carrier_id', carrierId)
          .order('created_at', { ascending: false })
          .limit(50);

        if (!docsRes.error && Array.isArray(docsRes.data)) {
          base.docs_check_supported = true;

          let hasW9 = false;
          let hasIns = false;
          let hasRA = false;
          let hasPacket = false;

          for (const d of docsRes.data as any[]) {
            const kinds = inferCarrierDocKind({ type: d.type, name: d.name });
            if (kinds.isW9) hasW9 = true;
            if (kinds.isInsurance) hasIns = true;
            if (kinds.isRateAgreement) hasRA = true;
            if (kinds.isCarrierPacket) hasPacket = true;
          }

          base.has_w9 = hasW9;
          base.has_insurance = hasIns;
          base.has_rate_agreement = hasRA;
          base.has_carrier_packet = hasPacket;
        } else {
          base.docs_check_supported = false;
        }
      } catch (e) {
        base.docs_check_supported = false;
      }

      setCarrierComplianceCache((prev) => ({ ...prev, [carrierId]: base }));
    } finally {
      setComplianceLoading((p) => ({ ...p, [carrierId]: false }));
    }
  };

  const buildComplianceWarnings = (c?: CarrierCompliance | null) => {
    const warnings: string[] = [];
    if (!c) return warnings;

    const s = Number(c.score ?? NaN);
    if (Number.isFinite(s)) {
      if (s < 65) warnings.push(`Low trust score (${s}). Consider verifying compliance before booking.`);
      else if (s < 85) warnings.push(`Moderate trust score (${s}). Review compliance docs before booking.`);
    }

    // Only warn about docs if we *successfully* checked docs
    if (c.docs_check_supported) {
      if (c.has_w9 === false) warnings.push('Missing W9 on file.');
      if (c.has_insurance === false) warnings.push('Missing insurance/COI on file.');
      if (c.has_rate_agreement === false) warnings.push('Missing carrier rate agreement on file.');
      if (c.has_carrier_packet === false) warnings.push('Missing carrier packet on file.');
    }

    return warnings;
  };

  const guardCarrierAction = async ({
    carrierId,
    title,
    onProceed,
  }: {
    carrierId: string | null;
    title: string;
    onProceed: () => void | Promise<void>;
  }) => {
    const cid = carrierId ? String(carrierId) : '';
    if (!cid || !isUuid(cid)) {
      await onProceed();
      return;
    }

    // ensure compliance loaded
    if (!carrierComplianceCache[cid]) {
      await fetchCarrierCompliance(cid);
    }

    
    // Prefetch route guards for this carrier on this load
    if (!routeGuardsByCarrier[cid]) {
      await fetchRouteGuardsForCarrier(cid);
    }

const snap = carrierComplianceCache[cid] ?? null;
    const warnings = buildComplianceWarnings(snap);

    if (warnings.length === 0) {
      await onProceed();
      return;
    }

    const detail = warnings.map((w) => `• ${w}`).join('\n');

    Alert.alert(
      title,
      `${detail}\n\nProceed anyway?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Proceed',
          style: 'default',
          onPress: () => {
            Promise.resolve(onProceed()).catch(() => {});
          },
        },
      ],
      { cancelable: true }
    );
  };

  // ✅ PHASE 2: fetch recommendations (safe fallback if RPC missing)
  const fetchRecommended = async (loadId: string) => {
    if (!loadId) return;
    if (!isUuid(loadId)) return;

    setRecLoading(true);
    setRecHint(null);

    try {
      const { data, error } = await supabase.rpc('recommend_carriers_for_load', {
        p_load_id: loadId,
        p_limit: 6,
      });

      if (error) {
        console.warn('recommend_carriers_for_load error:', error);
        setRecommended([]);
        // If function not deployed yet, hint user without breaking UI.
        const msg = String(error.message || '');
        if (msg.toLowerCase().includes('function') || msg.toLowerCase().includes('rpc')) {
          setRecHint('Auto-match not available yet (RPC missing). Run the Phase 2 SQL function, then refresh.');
        } else {
          setRecHint('Auto-match temporarily unavailable. You can still use Suggested Carriers below.');
        }
        return;
      }

      const rows = (Array.isArray(data) ? data : []) as any[];
      const normalized: RecommendedCarrierRow[] = rows.map((r) => ({
        carrier_id: String(r.carrier_id),
        carrier_name: r.carrier_name ?? null,
        score: r.score != null ? Number(r.score) : null,
        grade: r.grade ?? null,
        fit_score: r.fit_score != null ? Number(r.fit_score) : null,
        reasons: Array.isArray(r.reasons) ? (r.reasons as string[]) : null,
      }));

      setRecommended(normalized);

      // Prefetch compliance in background for top results (makes Assign warnings instant)
      normalized.slice(0, 3).forEach((r) => {
        if (r.carrier_id) fetchCarrierCompliance(r.carrier_id);
      });
    } catch (e) {
      console.warn('fetchRecommended exception:', e);
      setRecommended([]);
      setRecHint('Auto-match temporarily unavailable. You can still use Suggested Carriers below.');
    } finally {
      setRecLoading(false);
    }
  };

  useEffect(() => {
    if (!rawId) return;
    setRiskAck(false);

    if (!isUuid(rawId)) {
      console.warn('Invalid load id param:', rawId);
      router.replace('/(tabs)/loads/index');
      return;
    }

    let cancelled = false;

    const hydrateSession = async () => {
      const { data } = await supabase.auth.getSession();
      const uid = data.session?.user?.id ?? null;

      setUserId(uid);
      if (!uid) {
        setRole(null);
        setActorCarrierId(null);
        setActorShipperId(null);
        return { uid: null, role: null, carrierId: null, shipperId: null };
      }

      // Get role from profiles
      const { data: prof, error: profErr } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', uid)
        .single();

      if (profErr) {
        console.error('hydrateSession profiles error:', profErr);
        setRole(null);
        setActorCarrierId(null);
        setActorShipperId(null);
        return { uid, role: null, carrierId: null, shipperId: null };
      }

      const r = (prof?.role as any) ?? null;
      setRole(r);

      // Resolve actor IDs for scoping loads
      if (r === 'carrier') {
        const { data: car } = await supabase.from('carriers').select('id').eq('user_id', uid).maybeSingle();
        const carrierId = (car as any)?.id ?? null;
        setActorCarrierId(carrierId);
        setActorShipperId(null);
        return { uid, role: r, carrierId, shipperId: null };
      }

      if (r === 'shipper') {
        const { data: ship } = await supabase.from('shippers').select('id').eq('user_id', uid).maybeSingle();
        const shipperId = (ship as any)?.id ?? null;
        setActorShipperId(shipperId);
        setActorCarrierId(null);
        return { uid, role: r, carrierId: null, shipperId };
      }

      // broker or unknown role
      setActorCarrierId(null);
      setActorShipperId(null);
      return { uid, role: r, carrierId: null, shipperId: null };
    };

            const fetchPicklists = async () => {
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess.session?.user?.id;
      setUserId(uid ?? null);
      if (!uid) return;

      const [carRes, shipRes] = await Promise.all([
        supabase
          .from('carriers')
          .select('id, name, home_city, home_state, equipment, preferred_lanes')
          .eq('user_id', uid)
          .order('name'),
        supabase
          .from('shippers')
          .select('id, name, company, company_name')
          .eq('user_id', uid)
          .order('created_at', { ascending: false }),
      ]);

      // ✅ Step 6: attach carrier score + grade (one row per carrier per user)
      const carList = (carRes.data ?? []) as CarrierMini[];
      const carIds = carList.map((c) => c.id).filter(Boolean);

      let scoreMap: Record<string, { score: number | null; grade: string | null }> = {};
      if (carIds.length) {
        const { data: scoreRows, error: scoreErr } = await supabase
          .from('carrier_scores')
          .select('carrier_id, score, grade')
          .eq('user_id', uid)
          .in('carrier_id', carIds);

        if (scoreErr) {
          console.warn('fetchPicklists carrier_scores warning:', scoreErr);
        } else {
          (scoreRows ?? []).forEach((r: any) => {
            const cid = String(r.carrier_id);
            scoreMap[cid] = {
              score: r.score != null ? Number(r.score) : null,
              grade: r.grade ?? null,
            };
          });
        }
      }

      setCarriers(
        carList.map((c) => ({
          ...c,
          score: scoreMap[c.id]?.score ?? null,
          grade: scoreMap[c.id]?.grade ?? null,
        }))
      );

      if (shipRes.data) setShippers(shipRes.data as ShipperMini[]);
    };
    const run = async () => {
      const ctx = await hydrateSession();
      if (cancelled) return;
      await Promise.resolve(fetchOrgContacts());
      if (!ctx.uid) {
        router.replace('/login');
        return;
      }

      await fetchLoad(rawId);
      fetchDocs(rawId);
      fetchPicklists();

      // ensure timeline & offers load
      fetchEvents(rawId);
      fetchOffers(rawId);
      fetchActionsForLoad(rawId);
    };

    run();

    return () => {
      cancelled = true;
    };
  }, [rawId, router]);

  // ✅ Refresh documents list (used after uploads; keeps flags in sync)
  const refreshDocs = useCallback(async () => {
    if (!rawId || !isUuid(rawId)) return;

    setDocsLoading(true);
    try {
      const { data, error } = await supabase
        .from('documents')
        .select('id,name,type,bucket,path,file_path,url,created_at,notes')
        .eq('load_id', rawId)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error loading documents for load', error);
        return;
      }

      if (data) setDocuments(data as DocumentRow[]);
      await fetchDocFlags(rawId);
    } finally {
      setDocsLoading(false);
    }
  }, [rawId]);

  // ✅ Carrier/Broker upload flow with doc-type picker (no extra screens needed)
  
  // ✅ Step 4.2 — auto-log low margin once per load (resets when margin recovers)
  useEffect(() => {
    if (!load?.id) return;

    const brokerRateNow = num(load.broker_rate);
    const carrierRateNow = num(load.carrier_rate);
    const fuelCostNow = num(load.fuel_cost);
    const accessorialsNow = num(load.accessorials);
    const totalCostNow = carrierRateNow + fuelCostNow + accessorialsNow;

    const computedMarginNow = brokerRateNow - totalCostNow;
    const dbMarginNow = (load as any).margin;
    const marginDollarsNow = Number.isFinite(Number(dbMarginNow)) ? num(dbMarginNow) : computedMarginNow;
    const marginPctNow = brokerRateNow > 0 ? (marginDollarsNow / brokerRateNow) * 100 : 0;

    const TARGET = 10;

    if (brokerRateNow > 0 && marginPctNow < TARGET) {
      logLowMarginEvent(load.id, marginPctNow, TARGET);
    } else {
      // allow future logging if margin recovers
      lastLowMarginLoggedRef.current = null;
    }
  }, [load?.id, load?.broker_rate, load?.carrier_rate, load?.fuel_cost, load?.accessorials, (load as any)?.margin]);

  const handleOpenDocument = async (doc: DocumentRow) => {
    try {
      if (doc.url) {
        await Linking.openURL(doc.url);
        return;
      }

      const bucket = doc.bucket || 'documents';
      const path = doc.path || doc.file_path;

      if (!bucket || !path) {
        Alert.alert('Missing file', 'No storage path is set for this document.');
        return;
      }

      const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60 * 60);
      if (error || !data?.signedUrl) {
        console.error('Error creating signed URL', error);
        Alert.alert('Error', 'Could not create a download link.');
        return;
      }

      await Linking.openURL(data.signedUrl);
    } catch (err) {
      console.error('handleOpenDocument error', err);
      Alert.alert('Error', 'Something went wrong opening the document.');
    }
  };

  // Suggested carriers (existing)
  const suggestedCarriers = useMemo(() => {
    if (!load) return [];
    const oState = (load.origin_state || '').toUpperCase();
    const dState = (load.destination_state || '').toUpperCase();
    const eq = (load.equipment || '').toLowerCase();

    const score = (c: CarrierMini) => {
      let s = 0;
      const cState = (c.home_state || '').toUpperCase();
      const cEq = (c.equipment || '').toLowerCase();
      const lanes = (c.preferred_lanes || '').toLowerCase();

      if (oState && cState && oState === cState) s += 3;
      if (dState && lanes.includes(dState.toLowerCase())) s += 2;
      if (eq && cEq && cEq.includes(eq)) s += 2;
      if (lanes && oState && lanes.includes(oState.toLowerCase())) s += 1;

      return s;
    };

    return [...carriers]
      .map((c) => ({ c, s: score(c) }))
      .sort((a, b) => b.s - a.s)
      .filter((x) => x.s > 0)
      .slice(0, 8)
      .map((x) => x.c);
  }, [carriers, load]);


// ✅ STEP 8A — Local Auto‑Match (no RPC required)
// If the Phase 2 RPC isn’t deployed yet, we still generate ranked recommendations
// using carrier_scores + lane/equipment fit heuristics.
const localRecommended = useMemo<RecommendedCarrierRow[]>(() => {
  if (!load) return [];

  const oState = (load.origin_state || '').toUpperCase();
  const dState = (load.destination_state || '').toUpperCase();
  const eq = (load.equipment || '').toLowerCase();

  // Reuse the same heuristic scoring as "Suggested", but turn it into a 0–100 fit score.
  const fitPoints = (c: CarrierMini) => {
    let s = 0;
    const cState = (c.home_state || '').toUpperCase();
    const cEq = (c.equipment || '').toLowerCase();
    const lanes = (c.preferred_lanes || '').toLowerCase();

    if (oState && cState && oState === cState) s += 3;
    if (dState && lanes.includes(dState.toLowerCase())) s += 2;
    if (eq && cEq && cEq.includes(eq)) s += 2;
    if (lanes && oState && lanes.includes(oState.toLowerCase())) s += 1;

    return s; // 0..8
  };

  const toFitScore = (p: number) => Math.round((Math.max(0, Math.min(8, p)) / 8) * 100);

  const rows = carriers
    .map((c) => {
      const points = fitPoints(c);
      const fit = toFitScore(points);

      const base = c.score != null ? Number(c.score) : null; // 0..100 (or null)
      // Weighted blend (defaults: unknown carrier score treated as 60).
      const blended = Math.round((0.6 * (base != null ? base : 60)) + (0.4 * fit));

      const reasons: string[] = [];
      if (oState && (c.home_state || '').toUpperCase() === oState) reasons.push(`Based in ${oState}`);
      if (dState && (c.preferred_lanes || '').toLowerCase().includes(dState.toLowerCase())) reasons.push(`Likes ${dState} lanes`);
      if (eq && (c.equipment || '').toLowerCase().includes(eq)) reasons.push(`Equipment match (${load.equipment})`);
      if (!reasons.length) reasons.push('General fit');

      return {
        carrier_id: c.id,
        carrier_name: c.name ?? null,
        score: base != null ? Math.round(base) : null,
        grade: c.grade ?? null,
        fit_score: fit,
        reasons: [`Local match ${blended}/100`, ...reasons].slice(0, 4),
      } as RecommendedCarrierRow & { __rank: number; __points: number };
    })
    .filter((r: any) => Number(r.fit_score ?? 0) > 0 || Number(r.score ?? 0) > 0)
    .sort((a: any, b: any) => {
      const ar = (a.__rank as number) ?? 0;
      const br = (b.__rank as number) ?? 0;
      // Primary: blended (stored in reasons[0], but we also compute quickly here)
      const aScore = (a.score != null ? a.score : 60) * 0.6 + (a.fit_score != null ? a.fit_score : 0) * 0.4;
      const bScore = (b.score != null ? b.score : 60) * 0.6 + (b.fit_score != null ? b.fit_score : 0) * 0.4;
      if (bScore !== aScore) return bScore - aScore;
      return (b.__points ?? 0) - (a.__points ?? 0);
    })
    .slice(0, 6)
    .map((r: any) => {
      const { __rank, __points, ...clean } = r;
      return clean as RecommendedCarrierRow;
    });

  return rows;
}, [load, carriers]);

  const autoMatchRows = recommended.length ? recommended : localRecommended;
  const autoMatchModeLabel = recommended.length ? 'Recommended (Auto‑Match)' : 'Recommended (Local Auto‑Match)';

  // Prefetch trust/compliance for top local recommendations (so Assign warnings are instant)
  useEffect(() => {
    if (recommended.length) return;
    localRecommended.slice(0, 3).forEach((r) => {
      if (r?.carrier_id) fetchCarrierCompliance(String(r.carrier_id));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recommended.length, localRecommended]);

  // ✅ STEP 7A — Load Health Score (0–100)
  const loadHealth = useMemo(() => {
    if (!load) return null;
    const cs = load.carrier_id ? carriers.find((c) => c.id === load.carrier_id)?.score ?? null : null;
    return calcLoadHealth(load, cs);
  }, [load, carriers]);

// ✅ STEP 7B — Load Intelligence Panel helpers
  const loadMoney = useMemo(() => {
    if (!load) return null;

    const broker = num((load as any).broker_rate ?? (load as any).revenue ?? 0);
    const carrier = num((load as any).carrier_rate ?? (load as any).cost ?? 0);
    const fuel = num((load as any).fuel_cost ?? 0);
    const acc = num((load as any).accessorials ?? 0);

    const totalCost = carrier + fuel + acc;
    const marginDollars = Number.isFinite(Number((load as any).margin))
      ? Number((load as any).margin)
      : broker - totalCost;

    const marginPct = broker > 0 ? (marginDollars / broker) * 100 : 0;

    return { broker, carrier, fuel, acc, totalCost, marginDollars, marginPct };
  }, [load]);

  const docsSummary = useMemo(() => {
    const f = docFlags;
    if (!f) {
      return {
        supported: false,
        has_rate_con: false,
        has_bol: false,
        has_pod: false,
        has_invoice: false,
      };
    }
    return { supported: true, ...f };
  }, [docFlags]);

  const recommendedNextActions = useMemo(() => {
    const actions: Array<{ key: string; text: string; tone: 'good' | 'warn' | 'bad' }> = [];
    if (!load) return actions;

    const st = normalizeStatus(load.status);
    const m = loadMoney;

    if (m && m.broker > 0) {
      if (m.marginPct < 5) actions.push({ key: 'margin_critical', text: `Margin is critical (${m.marginPct.toFixed(1)}%). Re-price immediately.`, tone: 'bad' });
      else if (m.marginPct < 10) actions.push({ key: 'margin_low', text: `Margin is below target (${m.marginPct.toFixed(1)}%). Review margin fix.`, tone: 'warn' });
    }

    // Document gates (best-effort)
    if (docsSummary.supported) {
      if ((st === 'covered' || st === 'dispatched' || st === 'in_transit') && !docsSummary.has_rate_con) {
        actions.push({ key: 'ratecon_missing', text: 'Missing Rate Confirmation. Upload before dispatching.', tone: 'warn' });
      }
      if ((st === 'delivered' || st === 'invoiced' || st === 'paid') && !docsSummary.has_pod) {
        actions.push({ key: 'pod_missing', text: 'Missing POD. Upload before marking Delivered/Invoiced.', tone: 'warn' });
      }
      if ((st === 'invoiced' || st === 'paid') && !docsSummary.has_invoice) {
        actions.push({ key: 'invoice_missing', text: 'Missing Invoice. Upload before marking Invoiced/Paid.', tone: 'warn' });
      }
    }

    // Risk flags view (if present)
    if (risk) {
      const riskKeys = Object.keys(risk).filter((k) => k !== 'load_id' && k !== 'created_at');
      const anyTrue = riskKeys.some((k) => risk && risk[k] === true);
      if (anyTrue) actions.push({ key: 'risk_flags', text: 'Risk flags detected. Review before finalizing next status.', tone: 'bad' });
    }

    if (actions.length === 0) {
      actions.push({ key: 'ok', text: 'No immediate risks detected. Continue progressing the load.', tone: 'good' });
    }

    return actions.slice(0, 4);
  }, [load, loadMoney, docsSummary, risk]);

  const goToAlerts = useCallback(() => {
    if (!load?.id) return;
    router.push(`/(tabs)/alerts?load_id=${load.id}&only=open` as any);
  }, [router, load?.id]);

  const goToDocs = useCallback(() => {
    if (!load?.id) return;
    router.push(`/(tabs)/docs?load_id=${load.id}` as any);
  }, [router, load?.id]);

  const renderLoadIntelligencePanel = () => {
    if (!load || !loadHealth || !loadMoney) return null;

    const tierTone = healthToneStyle(loadHealth.tier);
    const badgeStyle =
      tierTone === 'good' ? styles.badgeGood : tierTone === 'warn' ? styles.badgeWarn : styles.badgeBad;

    const actionToneStyle = (t: 'good' | 'warn' | 'bad') =>
      t === 'good' ? styles.liActionGood : t === 'warn' ? styles.liActionWarn : styles.liActionBad;

    return (
      <View style={styles.liCard}>
        <View style={styles.liHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.liTitle}>Load Intelligence</Text>
            <Text style={styles.liSub}>
              {healthLabel(loadHealth)} • {STATUS_LABELS[normalizeStatus(load.status)] ?? (load.status ?? '—')}
            </Text>
          </View>
          <View style={[styles.liBadge, badgeStyle]}>
            <Text style={styles.liBadgeText}>{loadHealth.tier}</Text>
          </View>
        </View>

        <View style={styles.liGrid}>
          <View style={styles.liStat}>
            <Text style={styles.liStatLabel}>Broker</Text>
            <Text style={styles.liStatValue}>{money(loadMoney.broker)}</Text>
          </View>
          <View style={styles.liStat}>
            <Text style={styles.liStatLabel}>Total Cost</Text>
            <Text style={styles.liStatValue}>{money(loadMoney.totalCost)}</Text>
          </View>
          <View style={styles.liStat}>
            <Text style={styles.liStatLabel}>Margin</Text>
            <Text style={styles.liStatValue}>
              {money(loadMoney.marginDollars)} • {loadMoney.marginPct.toFixed(1)}%
            </Text>
          </View>
        </View>

        <View style={styles.liRow}>
          <Text style={styles.liRowLabel}>Docs</Text>
          <View style={styles.liChips}>
            <View style={[styles.liChip, docsSummary.supported && docsSummary.has_rate_con ? styles.liChipOn : styles.liChipOff]}>
              <Text style={styles.liChipText}>Rate Con</Text>
            </View>
            <View style={[styles.liChip, docsSummary.supported && docsSummary.has_bol ? styles.liChipOn : styles.liChipOff]}>
              <Text style={styles.liChipText}>BOL</Text>
            </View>
            <View style={[styles.liChip, docsSummary.supported && docsSummary.has_pod ? styles.liChipOn : styles.liChipOff]}>
              <Text style={styles.liChipText}>POD</Text>
            </View>
            <View style={[styles.liChip, docsSummary.supported && docsSummary.has_invoice ? styles.liChipOn : styles.liChipOff]}>
              <Text style={styles.liChipText}>Invoice</Text>
            </View>
          </View>
        </View>

        <View style={styles.liActions}>
          {recommendedNextActions.map((a) => (
            <View key={a.key} style={[styles.liAction, actionToneStyle(a.tone)]}>
              <Text style={styles.liActionText}>• {a.text}</Text>
            </View>
          ))}
        </View>

        <View style={styles.liButtons}>
          <TouchableOpacity style={styles.liBtn} onPress={goToAlerts}>
            <Text style={styles.liBtnText}>Open Alerts</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.liBtn, styles.liBtnOutline]} onPress={goToDocs}>
            <Text style={[styles.liBtnText, styles.liBtnOutlineText]}>Upload Docs</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.liBtn, styles.liBtnOutline]}
        disabled={false} // Step 3 fix: 'next' not in scope here
        onPress={() => {
              setShowBreakdown(true);
              fetchMarginFix(load.id);
            }}
          >
            <Text style={[styles.liBtnText, styles.liBtnOutlineText]}>Margin Fix</Text>
          </TouchableOpacity>

          <TouchableOpacity
  onPress={testAiBrief}
  style={{ padding: 12, borderRadius: 12, backgroundColor: '#111827', marginBottom: 10 }}
>
  <Text style={{ color: '#fff', fontWeight: '900', textAlign: 'center' }}>
    Test AI Summary
  </Text>
</TouchableOpacity>
        

          {escalationContact ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
              {escalationContact.phone ? (
                <TouchableOpacity
                  style={[styles.liBtn, styles.liBtnOutline]}
                  onPress={() => Linking.openURL(`tel:${escalationContact.phone}`)}
                >
                  <Text style={[styles.liBtnText, styles.liBtnOutlineText]}>Call Escalation</Text>
                </TouchableOpacity>
              ) : null}

              {escalationContact.phone ? (
                <TouchableOpacity
                  style={[styles.liBtn, styles.liBtnOutline]}
                  onPress={() => Linking.openURL(`sms:${escalationContact.phone}`)}
                >
                  <Text style={[styles.liBtnText, styles.liBtnOutlineText]}>Text Escalation</Text>
                </TouchableOpacity>
              ) : null}

              {escalationContact.email ? (
                <TouchableOpacity
                  style={[styles.liBtn, styles.liBtnOutline]}
                  onPress={() => Linking.openURL(`mailto:${escalationContact.email}`)}
                >
                  <Text style={[styles.liBtnText, styles.liBtnOutlineText]}>Email Escalation</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
</View>

        {loadHealth.reasons?.length ? (
          <View style={styles.liFoot}>
            <Text style={styles.liFootTitle}>Key drivers</Text>
            {loadHealth.reasons.slice(0, 3).map((r, i) => (
              <Text key={i} style={styles.liFootText}>• {r}</Text>
            ))}
          </View>
        ) : null}
      </View>
    );
  };


  // ✅ STEP 5B.2 — Create alert rows (deduped)
  const createAlertIfNotExists = useCallback(
    async (opts: {
      type: AlertType;
      severity?: 'low' | 'medium' | 'high';
      title: string;
      message: string;
      dedupeKey: string;
    }) => {
      if (!load?.id) return;

      const { data: userRes } = await supabase.auth.getUser();
      const user = userRes?.user;
      if (!user) return;

      // ✅ Dedupe: if an unresolved alert with the same key exists, skip
      const { data: existing, error: existingErr } = await supabase
        .from('load_alerts')
        .select('id')
        .eq('user_id', user.id)
        .eq('load_id', load.id)
        .eq('dedupe_key', opts.dedupeKey)
        .eq('is_resolved', false)
        .limit(1);

      if (!existingErr && existing && existing.length > 0) return;

      const normalizeSeverity = (s: any): 'low' | 'medium' | 'high' => {
        const v = String(s ?? 'medium').replace(/\s+/g, ' ').trim().toLowerCase();
        return v === 'low' || v === 'medium' || v === 'high' ? (v as any) : 'medium';
      };

      const sev = normalizeSeverity(opts.severity);
const { error: insErr } = await supabase.from('load_alerts').insert([
        {
          user_id: user.id,
          load_id: load.id,
          type: opts.type,
          severity: sev,
          title: opts.title,
          message: opts.message,
          dedupe_key: opts.dedupeKey,
        },
      ]);

      // Don’t crash the screen if alerts fail; just log it
      if (insErr) console.log('[load_alerts] insert failed', { raw: opts.severity, normalized: sev, code: insErr.code, message: insErr.message });
    },
    [load?.id]
  );

  // ✅ STEP 5B.3 — Run alert rules (margin + late dates)
  const runAlertChecks = useCallback(async () => {
    if (!load?.id) return;

    // Terminal statuses: don’t generate alerts after completion/cancel
    const statusUpper = normStatus(normalizeStatus(load.status));
    if (TERMINAL_STATUSES.has(statusUpper)) return;

    // --- LOW MARGIN (use your financial fields; revenue/cost also supported) ---
    const revenue = safeNum(load.revenue ?? load.broker_rate);
    const cost = safeNum(load.cost);

    // If cost isn’t present, compute from carrier + fuel + accessorials
    const computedCost =
      cost != null ? cost : safeNum(num(load.carrier_rate) + num(load.fuel_cost) + num(load.accessorials));

    const targetMarginPct = 10;

    if (revenue != null && computedCost != null && revenue > 0) {
      const marginDollars = revenue - computedCost;
      const marginPct = (marginDollars / revenue) * 100;

      if (marginPct < targetMarginPct) {
        await createAlertIfNotExists({
          type: 'LOW_MARGIN',
          severity: marginPct < targetMarginPct - 3 ? 'high' : 'medium',
          title: 'Low margin on this load',
          message: `Margin is ${marginPct.toFixed(1)}% (target ${targetMarginPct.toFixed(
            1
          )}%). Revenue $${revenue.toFixed(0)} vs cost $${computedCost.toFixed(0)}.`,
          dedupeKey: `LOW_MARGIN:${targetMarginPct.toFixed(1)}`,
        });
      }
    }

    // --- LATE PICKUP ---
    const pickup = toDateOnly(load.pickup_date ?? null);
    if (pickup) {
      const isPastDue = pickup.getTime() < todayStart().getTime();
      if (isPastDue) {
        await createAlertIfNotExists({
          type: 'LATE_PICKUP',
          severity: 'high',
          title: 'Pickup date is past due',
          message: `Pickup date appears past due (${new Date(load.pickup_date || '').toLocaleDateString()}).`,
          dedupeKey: `LATE_PICKUP:${pickup.toISOString().slice(0, 10)}`,
        });
      }
    }

    // --- LATE DELIVERY ---
    const delivery = toDateOnly(load.delivery_date ?? null);
    if (delivery) {
      const isPastDue = delivery.getTime() < todayStart().getTime();
      if (isPastDue) {
        await createAlertIfNotExists({
          type: 'LATE_DELIVERY',
          severity: 'high',
          title: 'Delivery date is past due',
          message: `Delivery date appears past due (${new Date(load.delivery_date || '').toLocaleDateString()}).`,
          dedupeKey: `LATE_DELIVERY:${delivery.toISOString().slice(0, 10)}`,
        });
      }
    }
  }, [
    load?.id,
    load?.status,
    load?.revenue,
    load?.cost,
    load?.broker_rate,
    load?.carrier_rate,
    load?.fuel_cost,
    load?.accessorials,
    load?.pickup_date,
    load?.delivery_date,
    createAlertIfNotExists,
  ]);

  // ✅ STEP 5B.3 — Auto-run checks when load data changes
  useEffect(() => {
    if (!load?.id) return;
    runAlertChecks();
  }, [
    load?.id,
    load?.status,
    load?.broker_rate,
    load?.carrier_rate,
    load?.fuel_cost,
    load?.accessorials,
    load?.pickup_date,
    load?.delivery_date,
    runAlertChecks,
  ]);



  const toggleCarrierSelect = (carrierId: string) => {
    setSelectedCarrierIds((prev) => ({ ...prev, [carrierId]: !prev[carrierId] }));
    // prefetch compliance on selection taps (feels instant later)
    fetchCarrierCompliance(carrierId);
  };


  // ✅ STEP 7B/7C — Guardrails: confirm before risky actions
  const confirmProceed = (title: string, message: string) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(title, message, [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Proceed', style: 'destructive', onPress: () => resolve(true) },
      ]);
    });



// ✅ STEP 8C — Risk Acknowledgement Gate (blocks risky actions until acknowledged)
// Uses load_risk_flags when available. Safe if the view is missing or returns null.
  const riskDetails = (() => {
  if (!risk) return null;

  const reasons: string[] = [];
  // Common fields we might have in the view
  const marginPct = Number((risk as any).margin_pct ?? NaN);
  const lowMargin = Boolean((risk as any).low_margin ?? (!Number.isNaN(marginPct) && marginPct < 10));
  const latePickup = Boolean((risk as any).late_pickup ?? false);
  const lateDelivery = Boolean((risk as any).late_delivery ?? false);
  const riskLevel = String((risk as any).risk_level ?? '').toUpperCase();

  if (lowMargin) reasons.push(`Low margin${Number.isNaN(marginPct) ? '' : ` (${marginPct.toFixed(1)}%)`}`);
  if (latePickup) reasons.push('Pickup is past due');
  if (lateDelivery) reasons.push('Delivery is past due');
  if (Array.isArray((risk as any).reasons)) {
    for (const r of (risk as any).reasons) {
      const s = String(r || '').trim();
      if (s) reasons.push(s);
    }
  }

  const uniq = Array.from(new Set(reasons)).slice(0, 5);
  const isHigh = riskLevel === 'HIGH' || riskLevel === 'RED' || lowMargin || latePickup || lateDelivery;

  return { isHigh, reasons: uniq };
  })();

// ✅ Phase 3.1 — Guardrails (hard + soft blocks)
// Hard blocks should require explicit acknowledgement before assigning carriers / advancing workflow.
  const guardrails = (() => {
  const hard: string[] = [];
  const soft: string[] = [];

  const rev = Number(load?.revenue ?? NaN);
  const cost = Number(load?.cost ?? NaN);
  const hasRev = Number.isFinite(rev) && rev > 0;
  const hasCost = Number.isFinite(cost) && cost >= 0;

  const marginPct = hasRev && hasCost ? ((rev - cost) / rev) * 100 : null;

  // Margin guardrail
  if (marginPct != null && marginPct < 10) {
    hard.push(`Margin below 10% (${marginPct.toFixed(1)}%)`);
  }

  // Docs guardrail (uses your load_doc_flags view when available)
  const df: any = (docFlags as any) || null;
  const missingDocs: string[] = [];
  if (df) {
    if (df.has_rate_con === false) missingDocs.push('Rate Confirmation');
    if (df.has_bol === false) missingDocs.push('BOL');
    if (df.has_pod === false) missingDocs.push('POD');
    if (df.has_invoice === false) missingDocs.push('Invoice');
  }
  // Only enforce doc requirements on later statuses (keep early workflow flexible)
  const st = (load?.status || '').toString().toLowerCase();
  if (missingDocs.length && (st === 'dispatched' || st === 'delivered' || st === 'invoiced' || st === 'paid')) {
    hard.push(`Missing required docs: ${missingDocs.join(', ')}`);
  } else if (missingDocs.length && st === 'covered') {
    soft.push(`Docs not complete yet: ${missingDocs.join(', ')}`);
  }

  // Carrier compliance guardrail for assigned carrier
  const cid = load?.carrier_id || null;
  if (cid) {
    const comp: any = (carrierComplianceCache as any)?.[cid] || null;
    if (comp?.docs_check_supported) {
      if (comp.has_w9 === false) hard.push('Carrier missing W9');
      if (comp.has_insurance === false) hard.push('Carrier missing Insurance');
    }
    if (comp?.insurance_expired) hard.push('Carrier insurance is expired');
    // Trust score soft warning
    if (comp?.trust_supported && typeof comp.score === 'number' && comp.score < 65) {
      soft.push(`Low carrier trust score (${comp.score})`);
    }
  } else {
    // If load is posted/covered without carrier, soft warning about coverage
    if (st === 'posted') soft.push('No carrier assigned yet');
  }

  // Merge risk flags (if present) as soft warnings (your risk view already blocks via riskAck)
  const rf: any = (risk as any) || null;
  if (rf && (rf.late_pickup || rf.late_delivery)) {
    soft.push('Timing risk flagged (late pickup/delivery)');
  }

  const uniq = (arr: string[]) => Array.from(new Set(arr.filter(Boolean)));
  return { hard: uniq(hard), soft: uniq(soft) };
  })();

const ensureGuardrailsAcknowledged = async (actionTitle: string) => {
  const hasHard = guardrails.hard.length > 0;
  const hasSoft = guardrails.soft.length > 0;

  if (!hasHard && !hasSoft) return true;
  if (guardAck) return true;

  const lines = [
    ...guardrails.hard.map((r) => `• ${r}`),
    ...guardrails.soft.map((r) => `• ${r}`),
  ].join('\n');

  return await new Promise<boolean>((resolve) => {
    const canContact =
      !!escalationContact && (!!(escalationContact as any).phone || !!(escalationContact as any).email);

    Alert.alert(
      actionTitle,
      `${lines}\n\nAcknowledge and proceed?`,
      [
        ...(canContact
          ? [
              {
                text: 'Contact',
                onPress: () => {
                  openContactOptions(escalationContact as any);
                  resolve(false);
                },
              },
            ]
          : []),
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        {
          text: 'Acknowledge',
          style: hasHard ? 'destructive' : 'default',
          onPress: () => {
            setGuardAck(true);
            resolve(true);
          },
        },
      ],
      { cancelable: true }
    );
  });
};

const ensureRiskAcknowledged = async (actionTitle: string) => {
  if (!riskDetails?.isHigh) return true;
  if (riskAck) return true;

  const lines = riskDetails.reasons.length
    ? riskDetails.reasons.map((r) => `• ${r}`).join('\n')
    : '• Elevated risk detected';

  return await new Promise<boolean>((resolve) => {
    const canContact =
      !!escalationContact && (!!(escalationContact as any).phone || !!(escalationContact as any).email);

    Alert.alert(
      actionTitle,
      `${lines}\n\nAcknowledge risk and proceed?`,
      [
        ...(canContact
          ? [
              {
                text: 'Contact',
                onPress: () => {
                  openContactOptions(escalationContact as any);
                  resolve(false);
                },
              },
            ]
          : []),
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        {
          text: 'Acknowledge & Proceed',
          style: 'destructive',
          onPress: () => {
            setRiskAck(true);
            resolve(true);
          },
        },
      ],
      { cancelable: true }
    );
  });
};

const ensureNotHighRisk = async (nextCarrierId?: string | null) => {
    if (!load) return true;

    const cs =
      nextCarrierId != null
        ? carriers.find((c) => c.id === nextCarrierId)?.score ?? null
        : load.carrier_id
          ? carriers.find((c) => c.id === load.carrier_id)?.score ?? null
          : null;

    const h = calcLoadHealth(load, cs);

    if (h.tier !== 'RED') return true;

    const bullets = h.reasons.slice(0, 3).map((r) => `• ${r}`).join('\n');
    return await confirmProceed(
      'High Risk Load',
      `${healthLabel(h)}

${bullets}

Do you want to proceed anyway?`
    );
  };

  const blastSelected = async () => {
    if (!load) return;

    const ids = Object.entries(selectedCarrierIds)
      .filter(([, v]) => v)
      .map(([k]) => k);

    if (ids.length === 0) {
      Alert.alert('Select carriers', 'Pick at least one carrier to blast.');
      return;
    }

    const existingPending = new Set(
      offers
        .filter((o) => getOfferStatus(o) === 'pending')
        .map((o) => o.carrier_id || '')
        .filter(Boolean)
    );

    const rows = ids
      .filter((cid) => !existingPending.has(cid))
      .map((cid) => ({
        load_id: load.id,
        carrier_id: cid,
        offer_status: 'pending',
        offer_rate: null,
        user_id: userId ?? null,
      }));

    if (rows.length === 0) {
      Alert.alert('Already sent', 'All selected carriers already have a pending request.');
      return;
    }

    const { error } = await supabase.from('load_offers').insert(rows);

    if (error) {
      console.error('Blast insert error', error);
      Alert.alert('Error', error.message || 'Could not send offers.');
      return;
    }

    logEvent('assignment', `Blast sent to ${rows.length} carrier(s): "${blastMessage}"`, {
      carrier_ids: rows.map((r) => r.carrier_id),
      message: blastMessage,
    });

    fetchOffers(load.id);
    Alert.alert('Sent', `Sent ${rows.length} availability request(s).`);
  };

  const updateOfferStatus = async (offerId: string, next: string) => {
    if (!load) return;

    const patch: any = { offer_status: next };
    patch.status = next;

    const { error } = await supabase.from('load_offers').update(patch).eq('id', offerId);

    if (error) {
      console.error('Offer update error', error);
      Alert.alert('Error', error.message || 'Could not update response.');
      return;
    }

    logEvent('assignment', `Carrier response: ${next}`, { offer_id: offerId, status: next });
    fetchOffers(load.id);
  };

  const acceptOffer = async (offerId: string) => {
    if (!load) return;
    if (acceptingOfferId) return;

    setAcceptingOfferId(offerId);

    // ✅ Step 7 guardrail: accepting an offer assigns a carrier
    const offer = offers.find((o) => o.id === offerId);
    const ok = await ensureNotHighRisk(offer?.carrier_id ?? null);
    if (!ok) {
      setAcceptingOfferId(null);
      return;
    }

    const { error } = await supabase.rpc('accept_load_offer', { p_offer_id: offerId });

    if (error) {
      console.error('acceptOffer error:', error);
      Alert.alert('Error', error.message || 'Could not accept offer.');
      setAcceptingOfferId(null);
      return;
    }

    logEvent('assignment', `Offer accepted`, { offer_id: offerId });

    fetchOffers(load.id);

    const { data: refreshed } = await supabase
      .from('loads')
      .select('carrier_id,status,covered_at,minutes_to_cover,posted_at')
      .eq('id', load.id)
      .single();

    if (refreshed) {
      setLoad((cur) => (cur ? { ...cur, ...(refreshed as any) } : cur));
      if ((refreshed as any).carrier_id) fetchCarrierCompliance(String((refreshed as any).carrier_id));
    }

    setAcceptingOfferId(null);
  };

  // ✅ Step 3: checklist toggle (stored in loads.checklist)
  const toggleChecklist = async (key: string) => {
    if (!load) return;
    if (savingChecklist) return;

    const current = load.checklist ?? {};
    const next = { ...current, [key]: !current[key] };

    if (key === 'pod_received' && !current[key]) {
      if (docFlags && !docFlags.has_pod) {
        Alert.alert('Missing POD', 'Upload a POD document first.');
        return;
      }
    }
    if (key === 'invoice_sent' && !current[key]) {
      if (docFlags && !docFlags.has_invoice) {
        Alert.alert('Missing Invoice', 'Upload an Invoice document first.');
        return;
      }
    }

    setSavingChecklist(true);
    setLoad({ ...load, checklist: next });

    const { error } = await supabase.from('loads').update({ checklist: next }).eq('id', load.id);

    if (error) {
      console.error('Checklist update error:', error);
      Alert.alert('Error', error.message || 'Failed to save checklist.');
      setLoad({ ...load, checklist: current });
      setSavingChecklist(false);
      return;
    }

    logEvent('checklist', `Checklist: ${key} → ${next[key] ? 'done' : 'not done'}`, { key, value: next[key] });
    triggerAiBrief(`checklist:${key}`);
    setSavingChecklist(false);
  };

  /**
   * ✅ PHASE 1: Robust status update with:
   * - lifecycle transition guard
   * - doc gates
   * - milestone timestamps
   * - refresh + history fetch
   */
  const updateStatus = async (newStatusRaw: string) => {
    if (!load) return;

    if (statusLockRef.current) return;
    statusLockRef.current = true;

    try {
      const current = normalizeStatus(load.status);
      const newStatus = normalizeStatus(newStatusRaw);

      if (savingStatus || current === newStatus) return;

      if (!canTransition(current, newStatus)) {
        Alert.alert(
          'Invalid status change',
          `You can’t go from "${STATUS_LABELS[current] ?? current}" to "${STATUS_LABELS[newStatus] ?? newStatus}".`
        );
        return;
      }

      const gate = canSetStatus(newStatus);
      if (!gate.ok) {
        Alert.alert('Missing requirement', gate.reason);
        return;
      }

      // ✅ STEP 8C: block risky lifecycle moves until acknowledged
      if (['covered', 'dispatched', 'in_transit'].includes(newStatus)) {
        const okRisk = await ensureRiskAcknowledged('Proceed with status change');
        if (!okRisk) return;
      }

      const previousRaw = load.status ?? null;

      setSavingStatus(true);
      setLoad({ ...load, status: newStatus });

      const nowIso = new Date().toISOString();
      const patch: any = { status: newStatus };

      // milestone timestamps
      if (newStatus === 'posted') patch.posted_at = load.posted_at ?? nowIso;
      if (newStatus === 'covered') patch.covered_at = load.covered_at ?? nowIso;
      if (newStatus === 'dispatched') patch.dispatched_at = load.dispatched_at ?? nowIso;
      if (newStatus === 'delivered') patch.delivered_at = load.delivered_at ?? nowIso;
      if (newStatus === 'invoiced') patch.invoiced_at = load.invoiced_at ?? nowIso;
      if (newStatus === 'paid') patch.paid_at = load.paid_at ?? nowIso;

      const { error } = await supabase.from('loads').update(patch).eq('id', load.id);

      if (error) {
        console.error('Status update error:', error);
        Alert.alert('Error', error.message || 'Failed to update status.');
        setLoad((cur) => (cur ? { ...cur, status: previousRaw } : cur));
        return;
      }

      // Write timeline event (safe, optional)
      logEvent('status', `Status: ${STATUS_LABELS[current] ?? current} → ${STATUS_LABELS[newStatus] ?? newStatus}`, {
        from: current,
        to: newStatus,
      });

      // Phase 11 Step 1: auto-generate an AI brief whenever the lifecycle status changes
      triggerAiBrief(`status:${newStatus}`);

      // Refresh load fields that are computed or server-set
      const { data: refreshed } = await supabase
        .from('loads')
        .select(
          'status, posted_at, covered_at, minutes_to_cover, dispatched_at, delivered_at, invoiced_at, paid_at, checklist'
        )
        .eq('id', load.id)
        .single();

      if (refreshed) setLoad((cur) => (cur ? { ...cur, ...(refreshed as any) } : cur));

      fetchDocFlags(load.id);
      fetchStatusHistory(load.id);
    } finally {
      setSavingStatus(false);
      statusLockRef.current = false;
    }
  };

  const openStatusPicker = () => {
    if (!load) return;

    const current = normalizeStatus(load.status);
    const candidates = STATUS_OPTIONS.filter((opt) => canTransition(current, opt.key));

    if (candidates.length === 0) {
      Alert.alert('No next steps', 'This load cannot advance further from its current status.');
      return;
    }

    Alert.alert(
      'Change Status',
      `Current: ${STATUS_LABELS[current] ?? current}`,
      [
        ...candidates.map((opt) => ({
          text: opt.label,
          onPress: () => updateStatus(opt.key),
        })),
        { text: 'Cancel', style: 'cancel' },
      ],
      { cancelable: true }
    );
  };

  const advanceStatus = () => {
    if (!load) return;
    const next = nextStatusFrom(load.status);
    if (!next) {
      Alert.alert('Complete', 'This load is already at the final status.');
      return;
    }
    updateStatus(next);
  };

  const updateAssignments = async (patch: Partial<LoadRow>) => {
    if (!load) return;
    if (savingAssign) return;

    // ✅ Guardrails: require acknowledgement before risky workflow changes
    const isAssigningCarrier = Object.prototype.hasOwnProperty.call(patch, 'carrier_id') && !!(patch as any).carrier_id;
    const isAdvancingStatus = Object.prototype.hasOwnProperty.call(patch, 'status');
    if (isAssigningCarrier || isAdvancingStatus) {
      const ok = await ensureGuardrailsAcknowledged(isAssigningCarrier ? 'Assign Carrier' : 'Update Status');
      if (!ok) return;
    }

    const previous = { ...load };
    setSavingAssign(true);

    setLoad({ ...load, ...patch });

    // ✅ CRITICAL: never update UI-only joined fields
    const { carrier_name, shipper_name, ...dbPatch } = patch as any;


        // ✅ STEP 8C: require risk acknowledgement before changing assignments on high-risk loads
    if (dbPatch?.carrier_id && dbPatch.carrier_id !== previous.carrier_id) {
      const okRisk = await ensureRiskAcknowledged('Assign carrier on a risky load');
      if (!okRisk) {
        setLoad(previous);
        setSavingAssign(false);
        return;
      }
    }

// ✅ Step 7 guardrail: carrier assignment
    if (dbPatch?.carrier_id && dbPatch.carrier_id !== previous.carrier_id) {
      const ok = await ensureNotHighRisk(dbPatch.carrier_id);
      if (!ok) {
        setLoad(previous);
        setSavingAssign(false);
        return;
      }
    }

    // ✅ Route Guards: if carrier is changing, evaluate server-side guards
    const newCarrierId = (dbPatch as any)?.carrier_id as string | undefined;
    const carrierChanged = !!(newCarrierId && newCarrierId !== previous.carrier_id);

    if (carrierChanged && newCarrierId) {
      const { data: guards, error: gErr } = await supabase.rpc('evaluate_route_guards', {
        p_load_id: load.id,
        p_carrier_id: newCarrierId,
      });

      if (gErr) {
        console.warn('evaluate_route_guards error:', gErr);
      } else if (Array.isArray(guards)) {
        setRouteGuardsByCarrier((prev) => ({ ...prev, [newCarrierId]: guards as RouteGuardRow[] }));

        const blocks = (guards as any[]).filter((x) => x?.severity === 'block');
        const warns = (guards as any[]).filter((x) => x?.severity === 'warn');

        if (blocks.length) {
          Alert.alert(
            'Assignment blocked',
            blocks.map((b) => `• ${b?.message || b?.rule || 'Blocked'}`).join('\n')
          );
          setLoad(previous);
          setSavingAssign(false);
          return;
        }

        if (warns.length) {
          const ok = await new Promise<boolean>((resolve) => {
            Alert.alert(
              'Route guard warning',
              warns.map((w) => `• ${w?.message || w?.rule || 'Warning'}`).join('\n'),
              [
                { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                { text: 'Proceed', style: 'default', onPress: () => resolve(true) },
              ]
            );
          });

          if (!ok) {
            setLoad(previous);
            setSavingAssign(false);
            return;
          }
        }
      }
    }

    // ✅ Use DB-enforced safe assignment for carrier changes (prevents bypass)
    let error: any = null;

    if (carrierChanged && newCarrierId) {
      const { error: aErr } = await supabase.rpc('assign_carrier_to_load_safe', {
        p_load_id: load.id,
        p_carrier_id: newCarrierId,
      });
      if (aErr) error = aErr;

      // remove carrier_id from subsequent update to avoid double-write
      delete (dbPatch as any).carrier_id;
    }

    // Update any remaining fields (status/shipper/etc.)
    if (!error && Object.keys(dbPatch).length > 0) {
      const { error: uErr } = await supabase.from('loads').update(dbPatch).eq('id', load.id);
      if (uErr) error = uErr;
    }

    if (error) {
      console.error('Assignment update error:', error);
      Alert.alert('Error', error.message || 'Failed to update assignment.');
      setLoad(previous);
      setSavingAssign(false);
      return;
    }

    if (typeof dbPatch.carrier_id !== 'undefined') {
      logEvent('assignment', `Carrier updated`, { carrier_id: dbPatch.carrier_id, carrier_name: carrier_name ?? null });
      if (dbPatch.carrier_id) fetchCarrierCompliance(String(dbPatch.carrier_id));
    }
    if (typeof dbPatch.shipper_id !== 'undefined') {
      logEvent('assignment', `Shipper updated`, { shipper_id: dbPatch.shipper_id, shipper_name: shipper_name ?? null });
    }

    // Refresh auto-match after assignment (optional but feels smart)
    fetchRecommended(load.id);

    setSavingAssign(false);
  };

  const cycleCarrier = () => {
    if (!load || !carriers.length) return;
    const idx = carriers.findIndex((c) => c.id === load.carrier_id);
    const next = carriers[(idx + 1) % carriers.length];

    guardCarrierAction({
      carrierId: next.id,
      title: 'Carrier Compliance Check',
      onProceed: async () => {
        await updateAssignments({ carrier_id: next.id, carrier_name: next.name ?? null });
      },
    });
  };

  const cycleShipper = () => {
    if (!load || !shippers.length) return;
    const idx = shippers.findIndex((s) => s.id === load.shipper_id);
    const next = shippers[(idx + 1) % shippers.length];
    updateAssignments({ shipper_id: next.id, shipper_name: shipperLabel(next) });
  };

  const startEditingLane = () => {
    if (!load) return;
    hydrateLaneFromLoad(load);
    setEditingLane(true);
  };

  const cancelEditingLane = () => {
    if (!load) return;
    hydrateLaneFromLoad(load);
    setEditingLane(false);
  };

  const saveLane = async () => {
    if (!load) return;
    if (savingLane) return;

    const o = parseCityState(editOrigin);
    const d = parseCityState(editDestination);

    if (!o.city || !d.city) {
      Alert.alert('Missing info', 'Origin and destination must include at least a city.');
      return;
    }

    const patch = {
      origin_city: o.city,
      origin_state: o.state,
      destination_city: d.city,
      destination_state: d.state,
    };

    const previous = { ...load };

    setSavingLane(true);
    setLoad({ ...load, ...patch });

    const { error } = await supabase.from('loads').update(patch).eq('id', load.id);

    if (error) {
      console.error('Save lane error:', error);
      Alert.alert('Error', error.message || 'Failed to save lane.');
      setLoad(previous);
      setSavingLane(false);
      return;
    }

    logEvent('lane', 'Lane updated', patch);

    // Recompute recommendations when lane changes
    fetchRecommended(load.id);

    setSavingLane(false);
    setEditingLane(false);
  };

  const startEditingFin = () => {
    if (!load) return;
    hydrateFinancialsFromLoad(load);
    setEditingFin(true);
  };

  const cancelEditingFin = () => {
    if (!load) return;
    hydrateFinancialsFromLoad(load);
    setEditingFin(false);
  };

  const saveFin = async () => {
    if (!load) return;
    if (savingFin) return;

    const broker = parseFloat((editBrokerRate || '0').replace(/,/g, ''));
    const carrier = parseFloat((editCarrierRate || '0').replace(/,/g, ''));
    const fuel = parseFloat((editFuelCost || '0').replace(/,/g, ''));
    const acc = parseFloat((editAccessorials || '0').replace(/,/g, ''));

    if ([broker, carrier, fuel, acc].some((v) => Number.isNaN(v))) {
      Alert.alert('Invalid numbers', 'All financial fields must be valid numbers.');
      return;
    }

    const pickup = normalizeDateInput(editPickupDate);
    const delivery = normalizeDateInput(editDeliveryDate);

    if (!isValidYYYYMMDD(pickup)) {
      Alert.alert('Invalid pickup date', 'Use format YYYY-MM-DD.');
      return;
    }
    if (!isValidYYYYMMDD(delivery)) {
      Alert.alert('Invalid delivery date', 'Use format YYYY-MM-DD.');
      return;
    }

    const totalCost = carrier + fuel + acc;

    const patch = {
      broker_rate: broker,
      carrier_rate: carrier,
      fuel_cost: fuel,
      accessorials: acc,

      revenue: broker,
      cost: totalCost,

      pickup_date: pickup ? pickup : null,
      delivery_date: delivery ? delivery : null,
    };

    const previous = { ...load };

    setSavingFin(true);
    setLoad({ ...load, ...patch });

    const { error } = await supabase.from('loads').update(patch).eq('id', load.id);

    if (error) {
      console.error('Save financials error:', error);
      Alert.alert('Error', error.message || 'Failed to save financials.');
      setLoad(previous);
      setSavingFin(false);
      return;
    }

    const { data: refreshed } = await supabase
      .from('loads')
      .select('broker_rate,carrier_rate,fuel_cost,accessorials,margin,revenue,cost,pickup_date,delivery_date')
      .eq('id', load.id)
      .single();

    if (refreshed) setLoad((cur) => (cur ? { ...cur, ...(refreshed as any) } : cur));

    logEvent('financials', 'Financials updated', { ...patch, total_cost: totalCost });
    fetchMarginFix(load.id);
    setSavingFin(false);
    setEditingFin(false);
  };

  if (!rawId) {
    return (
      <View style={styles.fullCenter}>
        <Text>Missing load ID.</Text>
      </View>
    );
  }

  if (loading || !load) {
    return (
      <View style={styles.fullCenter}>
        <ActivityIndicator />
      </View>
    );
  }

  const lane = `${load.origin_city ?? ''}${load.origin_state ? `, ${load.origin_state}` : ''} → ${
    load.destination_city ?? ''
  }${load.destination_state ? `, ${load.destination_state}` : ''}`;

  const statusKey = normalizeStatus(load.status);
  const statusLabel = STATUS_LABELS[statusKey] || 'Unknown';

  const aging = statusKey === 'posted' && load.posted_at ? formatMins(minutesSince(load.posted_at)) : null;
  const coveredIn = statusKey === 'covered' && load.minutes_to_cover != null ? formatMins(load.minutes_to_cover) : null;

  const brokerRate = num(load.broker_rate);
  const carrierRate = num(load.carrier_rate);
  const fuelCost = num(load.fuel_cost);
  const accessorials = num(load.accessorials);
  const totalCost = carrierRate + fuelCost + accessorials;

  const computedMargin = brokerRate - totalCost;
  const dbMargin = load.margin;
  const marginDollars = Number.isFinite(Number(dbMargin)) ? num(dbMargin) : computedMargin;
  const marginPct = brokerRate > 0 ? (marginDollars / brokerRate) * 100 : 0;

  const MIN_MARGIN_PCT = 10;
  const lowMargin = brokerRate > 0 && marginPct < MIN_MARGIN_PCT;
  const pillStyle = marginPct >= 15 ? styles.pillGood : marginPct >= 8 ? styles.pillOk : styles.pillBad;


  const carrierNameById = (cid: string | null) => {
    if (!cid) return 'Carrier';
    return carriers.find((c) => c.id === cid)?.name || 'Carrier';
  };

  const offerBadge = (statusRaw: string) => {
    const status = (statusRaw || 'pending').toLowerCase();
    if (status === 'pending') return styles.badgePending;
    if (status === 'interested') return styles.badgeYes;
    if (status === 'call_me') return styles.badgeCall;
    if (status === 'not_interested') return styles.badgeNo;
    if (status === 'accepted') return styles.badgeBooked;
    if (status === 'rejected') return styles.badgeNo;
    if (status === 'expired') return styles.badgePending;
    return styles.badgePending;
  };

  const hasPod = docFlags?.has_pod ?? false;
  const hasInv = docFlags?.has_invoice ?? false;
  const hasRC = docFlags?.has_rate_con ?? false;
  const hasBol = docFlags?.has_bol ?? false;

  // ✅ status badge tone
  const statusPillStyle =
    statusKey === 'paid'
      ? styles.statusPillGood
      : statusKey === 'cancelled'
      ? styles.statusPillBad
      : statusKey === 'posted'
      ? styles.statusPillWarn
      : styles.statusPillNeutral;

  // ✅ unify status history fields for rendering
  const getHistFrom = (h: UnifiedStatusRow) => normalizeStatus(h.from_status ?? h.old_status);
  const getHistTo = (h: UnifiedStatusRow) => normalizeStatus(h.to_status ?? h.new_status);

  // ✅ current carrier compliance snapshot (if available)
  const currentCarrierCompliance = load.carrier_id ? carrierComplianceCache[String(load.carrier_id)] : null;
  const currentTrustTone = trustTone(currentCarrierCompliance?.score);

  const trustPillStyle =
    currentTrustTone === 'good'
      ? styles.trustPillGood
      : currentTrustTone === 'warn'
      ? styles.trustPillWarn
      : currentTrustTone === 'bad'
      ? styles.trustPillBad
      : styles.trustPillNeutral;

  const trustText = (() => {
    if (!load.carrier_id) return 'Trust: —';
    const snap = currentCarrierCompliance;
    if (!snap) return complianceLoading[String(load.carrier_id)] ? 'Trust: …' : 'Trust: —';
    if (!snap.trust_supported) return 'Trust: —';
    const s = Number(snap.score ?? NaN);
    if (!Number.isFinite(s)) return 'Trust: —';
    return `Trust: ${Math.round(s)}`;
  })();

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.screen}>
      <AppHeader
        title={load.reference || 'Load Detail'}
        subtitle={lane || 'Load overview'}
        primaryActionLabel="Back"
        onPrimaryActionPress={() => router.back()}
      />

      <FlatList
        data={[]}
        keyExtractor={() => 'load-detail'}
        renderItem={null}
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <>

        {/* Phase 11 Step 3C — AI Actions Test Button */}
        <View style={styles.cardCompact}>
  <Pressable
    onPress={testAiActions}
    style={{
      backgroundColor: '#2563eb',
      paddingVertical: 10,
      borderRadius: 8,
      alignItems: 'center',
      marginBottom: 6,
    }}
  >
    <Text style={{ color: 'white', fontWeight: '600' }}>
      AI → Generate Actions (Test)
    </Text>
  </Pressable>
</View>
        {/* ✅ Phase 11 Step 4 — Next Actions (Action Queue) */}
        <View style={styles.cardCompact}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitleTight}>Next Actions</Text>
            {actionsLoading ? <Text style={styles.miniText}>Loading…</Text> : null}
          </View>

          {!actionsLoading && !actions?.length ? (
            <Text style={[styles.miniText, { marginTop: 6 }]}>No open actions 🎉</Text>
          ) : null}

          {actions?.length ? (
            <View style={{ marginTop: 8 }}>
              {actions.slice(0, 6).map((a) => (
                <View key={a.id} style={styles.actionRow}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={styles.actionTitle}>{a.title}</Text>
                    {a.reasons?.length ? (
                      <Text style={styles.actionReason} numberOfLines={3}>
                        {a.reasons.join(' • ')}
                      </Text>
                    ) : null}
                    <Text style={styles.actionMeta}>
                      {a.type}{typeof a.priority === 'number' ? ` • P${a.priority}` : ''}
                    </Text>
                  </View>

                  <TouchableOpacity
                    onPress={() => resolveAction(a.id)}
                    style={styles.resolveBtn}
                  >
                    <Text style={styles.resolveBtnText}>Resolve</Text>
                  </TouchableOpacity>
                </View>
              ))}

              {actions.length > 6 ? (
                <Text style={[styles.miniText, { marginTop: 8 }]}>
                  Showing 6 of {actions.length}. Open Queue tab for all.
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>



        {/* ✅ Orchestrator: Workflow / Blockers / Next Action (no regressions) */}
        {orchestration && (
          <View style={styles.cardCompact}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitleTight}>Workflow</Text>
              <View style={[styles.statusPill, orchestration.blockers?.some((b: any) => b.severity === 'block') ? styles.pillBad : styles.pillGood]}>
                <Text style={styles.statusPillText}>
                  {orchestration.blockers?.some((b: any) => b.severity === 'block') ? 'BLOCKED' : 'OK'}
                </Text>
              </View>
            </View>
            <Text style={styles.rowValueTight}>Status: {String(orchestration.statusBucket ?? 'unknown').toUpperCase()}</Text>

            {orchestration.blockers?.length ? (
              <View style={{ marginTop: 8 }}>
                {orchestration.blockers.map((b: any) => (
                  <Text key={b.key} style={styles.miniText}>• {b.title}{b.detail ? ` — ${b.detail}` : ''}</Text>
                ))}
              </View>
            ) : (
              <Text style={[styles.miniText, { marginTop: 8 }]}>No blockers 🎉</Text>
            )}

            {orchestration.nextRequiredAction ? (
              <Text style={[styles.miniText, { marginTop: 10 }]}>
                Next: {orchestration.nextRequiredAction.label} ({orchestration.nextRequiredAction.role})
              </Text>
            ) : null}
          </View>
        )}

        {/* ✅ PHASE 1: Lifecycle Header Card */}
        <View style={styles.cardCompact}>
          <View style={styles.lifecycleTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitleTight}>Lifecycle</Text>
              <Text style={styles.rowValueTight}>{lane}</Text>
            </View>

            <View style={[styles.statusPill, statusPillStyle]}>
              <Text style={styles.statusPillText}>{statusLabel}</Text>
            </View>
          </View>


          {loadHealth && (
            <View style={styles.healthRow}>
              <View
                style={[
                  styles.healthPill,
                  loadHealth.tier === 'GREEN'
                    ? styles.healthPillGood
                    : loadHealth.tier === 'YELLOW'
                      ? styles.healthPillWarn
                      : styles.healthPillBad,
                ]}
              >
                <Text style={styles.healthPillText}>{healthLabel(loadHealth)}</Text>
              </View>
              {loadHealth.reasons?.length ? (
                <Text style={styles.healthHint} numberOfLines={2}>
                  {loadHealth.reasons.join(' • ')}
                </Text>
              ) : null}
            </View>
          )}

          {aging ? <Text style={styles.rowValue}>⏱ Aging: {aging}</Text> : null}
          {coveredIn ? <Text style={styles.rowValue}>✅ Covered in: {coveredIn}</Text> : null}

          <View style={styles.lifecycleBtnsRow}>
            <TouchableOpacity
              style={[styles.bigButtonDark, savingStatus && { opacity: 0.6 }]}
              onPress={advanceStatus}
              disabled={savingStatus}
            >
              <Text style={styles.bigButtonDarkText}>Advance</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.bigButtonOutline, savingStatus && { opacity: 0.6 }]}
              onPress={openStatusPicker}
              disabled={savingStatus}
            >
              <Text style={styles.bigButtonOutlineText}>Change Status…</Text>
            </TouchableOpacity>
          </View>

          {/* ✅ STEP 5B.4 — Manual test button (optional) */}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 10 }}>
            <TouchableOpacity style={styles.outlineButton} onPress={() => runAlertChecks()}>
              <Text style={styles.outlineButtonText}>Run Alert Checks</Text>
            </TouchableOpacity>
          </View>


          {savingStatus ? <Text style={styles.savingText}>Saving status…</Text> : null}

          <View style={styles.divider} />

          <Text style={styles.rowLabel}>Milestones</Text>

          <View style={styles.milestoneRow}>
            <Text style={styles.milestoneKey}>Posted</Text>
            <Text style={styles.milestoneVal}>{load.posted_at ? formatWhen(load.posted_at) : '—'}</Text>
          </View>

          <View style={styles.milestoneRow}>
            <Text style={styles.milestoneKey}>Covered</Text>
            <Text style={styles.milestoneVal}>
              {load.covered_at
                ? `${formatWhen(load.covered_at)}${
                    load.minutes_to_cover != null ? ` • ${formatMins(load.minutes_to_cover)}` : ''
                  }`
                : '—'}
            </Text>
          </View>

          <View style={styles.milestoneRow}>
            <Text style={styles.milestoneKey}>Dispatched</Text>
            <Text style={styles.milestoneVal}>{load.dispatched_at ? formatWhen(load.dispatched_at) : '—'}</Text>
          </View>

          <View style={styles.milestoneRow}>
            <Text style={styles.milestoneKey}>Delivered</Text>
            <Text style={styles.milestoneVal}>{load.delivered_at ? formatWhen(load.delivered_at) : '—'}</Text>
          </View>

          <View style={styles.milestoneRow}>
            <Text style={styles.milestoneKey}>Invoiced</Text>
            <Text style={styles.milestoneVal}>{load.invoiced_at ? formatWhen(load.invoiced_at) : '—'}</Text>
          </View>

          <View style={styles.milestoneRow}>
            <Text style={styles.milestoneKey}>Paid</Text>
            <Text style={styles.milestoneVal}>{load.paid_at ? formatWhen(load.paid_at) : '—'}</Text>
          </View>
        </View>

        {renderLoadIntelligencePanel()}


        {/* ✅ STEP 7B: Key Contacts (Org Address Book) */}
        <View style={styles.card}>
          <View style={styles.timelineHeader}>
            <Text style={styles.cardTitle}>Key Contacts</Text>
            <TouchableOpacity
              style={styles.outlineButton}
              onPress={() => fetchOrgContacts()}
              disabled={orgContactsLoading}
            >
              <Text style={styles.outlineButtonText}>{orgContactsLoading ? 'Refreshing…' : 'Refresh'}</Text>
            </TouchableOpacity>
          </View>

          {orgContacts.length === 0 ? (
            <View>
            <Text style={styles.emptyText}>
              No contacts yet. Add dispatch/billing contacts in the Contacts tab to speed up calls & emails.
            </Text>
            <TouchableOpacity style={[styles.pillBtn, { marginTop: 10, alignSelf: 'flex-start' }]} onPress={() => router.push('/(tabs)/contacts')}>
              <Text style={styles.pillBtnText}>Go to Contacts</Text>
            </TouchableOpacity>
            </View>
          ) : (
            <View style={{ marginTop: 8 }}>
              {/* ✅ PHASE 7C: Top contact callout */}
              {primaryContact ? (
                <View style={styles.topContactCallout}>
                  <Text style={styles.topContactTitle}>
                    {primaryContact.source === 'key'
                      ? isAfterHours
                        ? 'After-hours contact'
                        : 'Top contact'
                      : 'Primary contact'}
                  </Text>

                  <Text style={styles.topContactBody} numberOfLines={2}>
                    {(primaryContact.contact.name || 'Unnamed') +
                      (primaryContact.contact.role_category ? ` • ${primaryContact.contact.role_category}` : '') +
                      (primaryContact.contact.after_hours ? ' • After hours' : '')}
                  </Text>

                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                    {primaryContact.contact.phone ? (
                      <>
                        <TouchableOpacity
                          style={styles.pillBtn}
                          onPress={() => Linking.openURL(`tel:${primaryContact.contact.phone}`)}
                        >
                          <Text style={styles.pillBtnText}>Call</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.pillBtn}
                          onPress={() => Linking.openURL(`sms:${primaryContact.contact.phone}`)}
                        >
                          <Text style={styles.pillBtnText}>Text</Text>
                        </TouchableOpacity>
                      </>
                    ) : null}

                    {primaryContact.contact.email ? (
                      <TouchableOpacity
                        style={styles.pillBtn}
                        onPress={() => Linking.openURL(`mailto:${primaryContact.contact.email}`)}
                      >
                        <Text style={styles.pillBtnText}>Email</Text>
                      </TouchableOpacity>
                    ) : null}

                    <TouchableOpacity style={styles.pillBtn} onPress={() => router.push('/(tabs)/contacts')}>
                      <Text style={styles.pillBtnText}>Contacts</Text>
                    </TouchableOpacity>
                  </View>

                  {primaryContact.source === 'org' ? (
                    <Text style={[styles.helperText, { marginTop: 8 }]}>
                      No role-based key contacts found. Showing the first reachable org contact.
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {sortedKeyContacts.slice(0, 6).map((c: OrgContactRow) => (
                <View key={c.id} style={styles.contactRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.contactName}>
                      {c.name || 'Unnamed'}
                      {c.role_category ? ` • ${c.role_category}` : ''}
                      {c.after_hours ? ' • After hours' : ''}
                    </Text>
                    <Text style={styles.contactSub}>
                      {[c.company, c.email, c.phone].filter(Boolean).join(' • ') || '—'}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    {c.phone ? (
                      <TouchableOpacity
                        style={styles.pillBtn}
                        onPress={() => Linking.openURL(`tel:${c.phone}`)}
                      >
                        <Text style={styles.pillBtnText}>Call</Text>
                      </TouchableOpacity>
                    ) : null}
                    {c.email ? (
                      <TouchableOpacity
                        style={styles.pillBtn}
                        onPress={() => Linking.openURL(`mailto:${c.email}`)}
                      >
                        <Text style={styles.pillBtnText}>Email</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              ))}

              {keyContacts.length === 0 ? (
                <Text style={styles.helperText}>
                  Tip: Set a contact’s Role Category to “dispatch” or “billing” (or enable After hours) so it shows here.
                </Text>
              ) : null}
            </View>
          )}

        </View>

        {/* Carrier Match + Blast */}
        <View style={styles.card}>
          <View style={styles.timelineHeader}>
            <Text style={styles.cardTitle}>Carrier Match</Text>
            <TouchableOpacity
              style={styles.outlineButton}
              onPress={() => fetchRecommended(load.id)}
              disabled={recLoading}
            >
              <Text style={styles.outlineButtonText}>{recLoading ? 'Refreshing…' : 'Refresh'}</Text>
            </TouchableOpacity>
          </View>

{/* ✅ PHASE 2 / STEP 8A: Recommended Carriers */}
<Text style={styles.rowLabel}>{autoMatchModeLabel}</Text>

{/* ✅ STEP 8B: One‑Click Smart Assign (best recommendation) */}
{autoMatchRows.length > 0 ? (
  <View style={{ flexDirection: 'row', marginTop: 8, alignItems: 'center' }}>
    <TouchableOpacity
      style={[styles.assignBtn, (savingAssign || recLoading) && { opacity: 0.6 }]}
      disabled={savingAssign || recLoading}
      onPress={async () => {
        if (!load) return;
        const best = autoMatchRows[0];
        const cid = String(best.carrier_id);
        const name =
          best.carrier_name || carriers.find((c) => c.id === cid)?.name || 'Carrier';

        // Risk + compliance + health guardrails
        const okRisk = await ensureRiskAcknowledged('Assign best carrier');
        if (!okRisk) return;

        const okHealth = await ensureNotHighRisk(cid);
        if (!okHealth) return;

        guardCarrierAction({
          carrierId: cid,
          title: 'Assign Best Carrier',
          onProceed: async () => {
            await updateAssignments({ carrier_id: cid, carrier_name: name });
            Alert.alert('Assigned', `Assigned to ${name}.`);
          },
        });
      }}
    >
      <Text style={styles.assignBtnText}>Assign Best</Text>
    </TouchableOpacity>

        {riskAck ? (
      <TouchableOpacity style={styles.outlineButton} onPress={() => setRiskAck(false)}>
        <Text style={styles.outlineButtonText}>Reset Risk Ack</Text>
      </TouchableOpacity>
    ) : null}

    {guardAck ? (
      <TouchableOpacity style={styles.outlineButton} onPress={() => setGuardAck(false)}>
        <Text style={styles.outlineButtonText}>Reset Guardrail Ack</Text>
      </TouchableOpacity>
    ) : null}
  </View>
) : null}


{recLoading ? (
  <View style={{ marginTop: 8 }}>
    <ActivityIndicator size="small" />
  </View>
) : autoMatchRows.length === 0 ? (
  <Text style={styles.emptyText}>
    {recHint
      ? recHint
      : 'No recommended carriers yet. Add carrier scores + lanes/equipment, then refresh.'}
  </Text>
) : (
  <View style={{ marginTop: 6 }}>
    {autoMatchRows.map((r) => {
      const cid = String(r.carrier_id);
      const name = r.carrier_name || carriers.find((c) => c.id === cid)?.name || 'Carrier';

      const fit = r.fit_score != null ? Math.round(Number(r.fit_score)) : null;
      const base = r.score != null ? Math.round(Number(r.score)) : null;
      const grade = r.grade || '—';
      const reasons = (r.reasons ?? []).slice(0, 3);

      // Trust preview pill (optional)
      const snap = carrierComplianceCache[cid];
      const tone = trustTone(snap?.score);
      const pill =
        tone === 'good'
          ? styles.trustPillGood
          : tone === 'warn'
          ? styles.trustPillWarn
          : tone === 'bad'
          ? styles.trustPillBad
          : styles.trustPillNeutral;

      const trustLabel =
        snap?.trust_supported && Number.isFinite(Number(snap?.score))
          ? `Trust ${Math.round(Number(snap?.score))}`
          : complianceLoading[cid]
          ? 'Trust …'
          : 'Trust —';

      return (
        <View key={cid} style={styles.recRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.recTitle}>{name}</Text>

            <Text style={styles.recMeta}>
              Fit {fit != null ? fit : '—'} • Score {base != null ? base : '—'} • Grade {grade}
            </Text>

            {reasons.length ? (
              <Text style={styles.recReasons} numberOfLines={2}>
                {reasons.map((x) => `• ${x}`).join('  ')}
              </Text>
            ) : (
              <Text style={styles.recReasons} numberOfLines={1}>• Smart match</Text>
            )}

            <View style={[styles.trustInlinePill, pill, { marginTop: 8 }]}>
              <Text style={styles.trustInlineText}>{trustLabel}</Text>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.assignBtn, savingAssign && { opacity: 0.6 }]}
            disabled={savingAssign}
            onPress={() => {
              guardCarrierAction({
                carrierId: cid,
                title: 'Assign Carrier',
                onProceed: async () => {
                  await updateAssignments({ carrier_id: cid, carrier_name: name });
                  Alert.alert('Assigned', `Assigned to ${name}.`);
                },
              });
            }}
          >
            <Text style={styles.assignBtnText}>Assign</Text>
          </TouchableOpacity>
        </View>
      );
    })}
  </View>
)}

          <View style={styles.divider} />

          {/* Existing Suggested Carriers (manual heuristic) */}
          <Text style={styles.rowLabel}>Suggested (Quick Heuristic)</Text>

          {suggestedCarriers.length === 0 ? (
            <Text style={styles.emptyText}>No suggested carriers yet. Add carrier home city/state and equipment.</Text>
          ) : (
            <>
              {suggestedCarriers.map((c) => {
                const selected = !!selectedCarrierIds[c.id];
                const sub = `${c.home_city || '—'}${c.home_state ? `, ${c.home_state}` : ''}${
                  c.equipment ? ` • ${c.equipment}` : ''
                }`;

                // small trust preview (optional)
                const snap = carrierComplianceCache[c.id];
                const tone = trustTone(snap?.score);
                const pill =
                  tone === 'good'
                    ? styles.trustPillGood
                    : tone === 'warn'
                    ? styles.trustPillWarn
                    : tone === 'bad'
                    ? styles.trustPillBad
                    : styles.trustPillNeutral;

                const trustLabel =
                  snap?.trust_supported && Number.isFinite(Number(snap?.score))
                    ? `Trust ${Math.round(Number(snap?.score))}`
                    : complianceLoading[c.id]
                    ? 'Trust …'
                    : 'Trust —';

                return (
                  <TouchableOpacity
                    key={c.id}
                    style={[styles.suggestRow, selected && styles.suggestRowSelected]}
                    onPress={() => toggleCarrierSelect(c.id)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.suggestTitle}>{c.name || 'Carrier'}</Text>
                      <Text style={styles.suggestSub}>{sub}</Text>

                      <Text style={styles.suggestMeta}>
                        Score {c.score != null ? Math.round(Number(c.score)) : '—'}{c.grade ? ` • ${c.grade}` : ''}
                      </Text>

                      <View style={[styles.trustInlinePill, pill, { marginTop: 6 }]}>
                        <Text style={styles.trustInlineText}>{trustLabel}</Text>
                      </View>
                    </View>

                    <View style={[styles.checkPill, selected && styles.checkPillOn]}>
                      <Text style={[styles.checkText, selected && styles.checkTextOn]}>{selected ? 'Selected' : 'Tap'}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}

              <Text style={styles.rowLabel}>Blast message</Text>
              <TextInput
                style={styles.input}
                value={blastMessage}
                onChangeText={setBlastMessage}
                placeholder="Message to carriers…"
              />

              <TouchableOpacity style={[styles.bigButton]} onPress={blastSelected}>
                <Text style={styles.bigButtonText}>Blast Selected</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* Offers / Responses + ACCEPT */}
        <View style={styles.card}>
          <View style={styles.timelineHeader}>
            <Text style={styles.cardTitle}>Carrier Offers</Text>
            <TouchableOpacity style={styles.outlineButton} onPress={() => fetchOffers(load.id)} disabled={offersLoading}>
              <Text style={styles.outlineButtonText}>{offersLoading ? 'Refreshing…' : 'Refresh'}</Text>
            </TouchableOpacity>
          </View>

          {offersLoading ? (
            <View style={{ marginTop: 6 }}>
              <ActivityIndicator size="small" />
            </View>
          ) : offers.length === 0 ? (
            <Text style={styles.emptyText}>No offers yet. Use "Blast Selected" to send requests.</Text>
          ) : (
            offers.map((o) => {
              const st = getOfferStatus(o);
              const rate = getOfferRate(o);
              const canAccept = st !== 'accepted' && st !== 'rejected' && st !== 'expired';

              const cid = o.carrier_id ? String(o.carrier_id) : '';
              const snap = cid ? carrierComplianceCache[cid] : null;
              const tone = trustTone(snap?.score);
              const pill =
                tone === 'good'
                  ? styles.trustPillGood
                  : tone === 'warn'
                  ? styles.trustPillWarn
                  : tone === 'bad'
                  ? styles.trustPillBad
                  : styles.trustPillNeutral;

              const trustLabel =
                cid && snap?.trust_supported && Number.isFinite(Number(snap?.score))
                  ? `Trust ${Math.round(Number(snap?.score))}`
                  : cid && complianceLoading[cid]
                  ? 'Trust …'
                  : 'Trust —';

              return (
                <View key={o.id} style={styles.offerRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.offerTitle}>{carrierNameById(o.carrier_id)}</Text>
                    <Text style={styles.offerMeta}>
                      {formatWhen(o.created_at)}
                      {rate != null ? ` • Offer ${money(rate)}` : ''}
                      {o.expires_at ? ` • Expires ${formatWhen(o.expires_at)}` : ''}
                    </Text>

                    <View style={[styles.trustInlinePill, pill, { marginTop: 6 }]}>
                      <Text style={styles.trustInlineText}>{trustLabel}</Text>
                    </View>
                  </View>

                  <View style={[styles.badge, offerBadge(st)]}>
                    <Text style={styles.badgeText}>{st.replace('_', ' ').toUpperCase()}</Text>
                  </View>

                  <View style={styles.offerBtns}>
                    <TouchableOpacity style={styles.miniBtn} onPress={() => updateOfferStatus(o.id, 'interested')}>
                      <Text style={styles.miniBtnText}>Yes</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.miniBtn} onPress={() => updateOfferStatus(o.id, 'call_me')}>
                      <Text style={styles.miniBtnText}>Call</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.miniBtn} onPress={() => updateOfferStatus(o.id, 'not_interested')}>
                      <Text style={styles.miniBtnText}>No</Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.bigButton,
                      { marginTop: 10, opacity: acceptingOfferId ? 0.6 : 1 },
                      !canAccept && { opacity: 0.6 },
                    ]}
                    disabled={!!acceptingOfferId || !canAccept}
                    onPress={() => {
                      const proceed = () =>
                        Alert.alert('Accept Offer', 'Accept this offer and reject the others?', [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Accept', style: 'default', onPress: () => acceptOffer(o.id) },
                        ]);

                      guardCarrierAction({
                        carrierId: o.carrier_id,
                        title: 'Compliance Warning',
                        onProceed: proceed,
                      });
                    }}
                  >
                    <Text style={styles.bigButtonText}>
                      {st === 'accepted' ? 'Accepted' : acceptingOfferId === o.id ? 'Accepting…' : 'Accept Offer'}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })
          )}
        </View>

        {/* ✅ Step 3: Required Docs + Checklist */}
        <View style={styles.card}>
          <View style={styles.timelineHeader}>
            <Text style={styles.cardTitle}>Required Docs</Text>
            <TouchableOpacity style={styles.outlineButton} onPress={() => fetchDocFlags(load.id)} disabled={flagsLoading}>
              <Text style={styles.outlineButtonText}>{flagsLoading ? 'Checking…' : 'Refresh'}</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.rowValue}>
          <Text style={styles.rowLabel}>Closeout Actions</Text>
          <View style={styles.lifecycleBtnsRow}>
            <TouchableOpacity
              style={[styles.bigButtonDark, !deliverGate.allowed && { opacity: 0.5 }]}
              disabled={!deliverGate.allowed || savingStatus}
              onPress={() => runCloseoutAction('deliver')}
            >
              <Text style={styles.bigButtonDarkText}>Mark Delivered</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.bigButtonOutline, !invoiceGate.allowed && { opacity: 0.5 }]}
              disabled={!invoiceGate.allowed || savingStatus}
              onPress={() => runCloseoutAction('invoice')}
            >
              <Text style={styles.bigButtonOutlineText}>Invoice Shipper</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.bigButtonOutline, !payGate.allowed && { opacity: 0.5 }]}
              disabled={!payGate.allowed || savingStatus}
              onPress={() => runCloseoutAction('pay')}
            >
              <Text style={styles.bigButtonOutlineText}>Pay Carrier</Text>
            </TouchableOpacity>
          </View>

            {hasPod ? '✅ POD' : '⬜ POD'} · {hasInv ? '✅ Invoice' : '⬜ Invoice'} · {hasRC ? '✅ Rate Con' : '⬜ Rate Con'} ·{' '}
            {hasBol ? '✅ BOL' : '⬜ BOL'}
          </Text>

          <Text style={styles.rowLabel}>Checklist</Text>

          {CHECK_ITEMS.map((item) => {
            const checked = !!(load.checklist ?? {})[item.key];
            return (
              <TouchableOpacity
                key={item.key}
                style={[styles.checkRow, checked && styles.checkRowOn]}
                onPress={() => toggleChecklist(item.key)}
                disabled={savingChecklist}
              >
                <Text style={[styles.checkBox, checked && styles.checkBoxOn]}>{checked ? '✓' : ''}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.checkLabel}>{item.label}</Text>
                  {item.hint ? <Text style={styles.checkHint}>{item.hint}</Text> : null}
                </View>
              </TouchableOpacity>
            );
          })}

          {savingChecklist ? <Text style={styles.savingText}>Saving checklist…</Text> : null}
        </View>

        {/* ✅ PHASE 1: Status History */}
        <View style={styles.card}>
          <View style={styles.timelineHeader}>
            <Text style={styles.cardTitle}>Status History</Text>
            <TouchableOpacity style={styles.outlineButton} onPress={() => fetchStatusHistory(load.id)} disabled={historyLoading}>
              <Text style={styles.outlineButtonText}>{historyLoading ? 'Refreshing…' : 'Refresh'}</Text>
            </TouchableOpacity>
          </View>

          {historyLoading ? (
            <View style={{ marginTop: 6 }}>
              <ActivityIndicator size="small" />
            </View>
          ) : statusHistory.length === 0 ? (
            <Text style={styles.emptyText}>No status history yet.</Text>
          ) : (
            statusHistory.map((h) => {
              const from = getHistFrom(h);
              const to = getHistTo(h);
              const fromLabel = STATUS_LABELS[from] ?? from;
              const toLabel = STATUS_LABELS[to] ?? to;

              return (
                <View key={h.id} style={styles.eventRow}>
                  <View style={styles.eventDot} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.eventTitle}>
                      {fromLabel} → {toLabel}
                    </Text>
                    <Text style={styles.eventMeta}>STATUS • {formatWhen(h.created_at)}</Text>
                    {h.note ? <Text style={styles.eventMeta}>{h.note}</Text> : null}
                  </View>
                </View>
              );
            })
          )}
        </View>

        {/* Timeline */}
        <View style={styles.card}>
          <View style={styles.timelineHeader}>
            <Text style={styles.cardTitle}>Timeline</Text>
            <TouchableOpacity style={styles.outlineButton} onPress={() => fetchEvents(load.id)} disabled={eventsLoading}>
              <Text style={styles.outlineButtonText}>{eventsLoading ? 'Refreshing…' : 'Refresh'}</Text>
            </TouchableOpacity>
          </View>

          {eventsLoading ? (
            <View style={{ marginTop: 6 }}>
              <ActivityIndicator size="small" />
            </View>
          ) : events.length === 0 ? (
            <Text style={styles.emptyText}>No activity yet.</Text>
          ) : (
            events.map((ev) => (
              <View key={ev.id} style={styles.eventRow}>
                <View style={styles.eventDot} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.eventTitle}>{ev.message || ev.type}</Text>
                  <Text style={styles.eventMeta}>
                    {String(ev.type || '').toUpperCase()} • {formatWhen(ev.created_at)}
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>

        {/* Status chips */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Status</Text>
          <View style={styles.statusRow}>
            {STATUS_OPTIONS.map((opt) => {
              const active = statusKey === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.statusChip, active && styles.statusChipActive]}
                  onPress={() => updateStatus(opt.key)}
                  disabled={savingStatus}
                >
                  <Text style={[styles.statusChipText, active && styles.statusChipTextActive]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={styles.savingText}>Status changes are lifecycle-validated.</Text>
        </View>

        {/* Assignments */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Assignments</Text>

          <Text style={styles.rowLabel}>Carrier</Text>
          <TouchableOpacity style={styles.selector} onPress={cycleCarrier} disabled={savingAssign}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={styles.selectorText} numberOfLines={1}>
                {load.carrier_name
                  ? load.carrier_name
                  : carriers.length
                  ? 'Tap to cycle carriers'
                  : 'No carriers yet — add one'}
              </Text>

              {/* ✅ PHASE 1 #2D: trust badge */}
              {load.carrier_id ? (
                <View style={[styles.trustBadge, trustPillStyle]}>
                  <Text style={styles.trustBadgeText}>{trustText}</Text>
                </View>
              ) : null}
            </View>
          </TouchableOpacity>

          {/* ✅ PHASE 1 #2D: compliance details */}
          {load.carrier_id && carrierComplianceCache[String(load.carrier_id)] ? (
            <View style={styles.complianceBox}>
              <Text style={styles.complianceTitle}>Compliance</Text>

              {(() => {
                const snap = carrierComplianceCache[String(load.carrier_id)];
                const canShowDocs = !!snap?.docs_check_supported;

                if (!canShowDocs && !snap?.trust_supported) {
                  return <Text style={styles.complianceMeta}>No compliance sources available yet (safe fallback).</Text>;
                }

                return (
                  <>
                    {snap?.trust_supported ? (
                      <Text style={styles.complianceMeta}>
                        Trust Score: {Number.isFinite(Number(snap?.score)) ? Math.round(Number(snap?.score)) : '—'}
                        {snap?.grade ? ` (${snap.grade})` : ''}
                      </Text>
                    ) : null}

                    {snap?.docs_check_supported ? (
                      <Text style={styles.complianceMeta}>
                        {boolLabel(snap.has_w9)} W9 · {boolLabel(snap.has_insurance)} Insurance · {boolLabel(snap.has_rate_agreement)} Rate Agreement ·{' '}
                        {boolLabel(snap.has_carrier_packet)} Packet
                      </Text>
                    ) : (
                      <Text style={styles.complianceMeta}>
                        Carrier doc check not available yet (missing documents.carrier_id or RLS/view). Trust still works if enabled.
                      </Text>
                    )}
                  </>
                );
              })()}
            </View>
          ) : null}

          <Text style={styles.rowLabel}>Shipper</Text>
          <TouchableOpacity style={styles.selector} onPress={cycleShipper} disabled={savingAssign}>
            <Text style={styles.selectorText} numberOfLines={1}>
              {load.shipper_name ? load.shipper_name : shippers.length ? 'Tap to cycle shippers' : 'No shippers yet — add one'}
            </Text>
          </TouchableOpacity>

          {savingAssign ? <Text style={styles.savingText}>Saving assignment…</Text> : null}

          <View style={{ flexDirection: 'row', marginTop: 10 }}>
            <TouchableOpacity style={[styles.smallButton, { marginRight: 8 }]} onPress={() => router.push('/(tabs)/carriers/new')}>
              <Text style={styles.smallButtonText}>+ New Carrier</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.smallButton} onPress={() => router.push('/(tabs)/shippers/new')}>
              <Text style={styles.smallButtonText}>+ New Shipper</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Lane */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>Lane</Text>
            {isBroker && !editingLane ? (
              <TouchableOpacity style={styles.outlineButton} onPress={startEditingLane}>
                <Text style={styles.outlineButtonText}>Edit</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {!editingLane ? (
            <>
              <Text style={styles.rowLabel}>Origin</Text>
              <Text style={styles.rowValue}>
                {load.origin_city ? `${load.origin_city}${load.origin_state ? `, ${load.origin_state}` : ''}` : '—'}
              </Text>

              <Text style={styles.rowLabel}>Destination</Text>
              <Text style={styles.rowValue}>
                {load.destination_city
                  ? `${load.destination_city}${load.destination_state ? `, ${load.destination_state}` : ''}`
                  : '—'}
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.rowLabel}>Origin (City, ST)</Text>
              <TextInput style={styles.input} value={editOrigin} onChangeText={setEditOrigin} placeholder="City, ST" autoCapitalize="words" />

              <Text style={styles.rowLabel}>Destination (City, ST)</Text>
              <TextInput
                style={styles.input}
                value={editDestination}
                onChangeText={setEditDestination}
                placeholder="City, ST"
                autoCapitalize="words"
              />

              <View style={styles.footerRow}>
                <TouchableOpacity style={styles.cancelButton} onPress={cancelEditingLane} disabled={savingLane}>
                  <Text style={styles.cancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.saveButton} onPress={saveLane} disabled={savingLane}>
                  <Text style={styles.saveText}>{savingLane ? 'Saving…' : 'Save Lane'}</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>

        {/* Financials */}
        <View style={[styles.cardCompact, lowMargin && styles.cardWarn]}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitleTight}>Financials</Text>
            {isBroker && !editingFin ? (
              <TouchableOpacity style={styles.outlineButton} onPress={startEditingFin}>
                <Text style={styles.outlineButtonText}>Edit</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {!editingFin ? (
            <>
              <View style={styles.rowBetween}>
                <Text style={styles.rowLabelBig}>Broker Rate</Text>
                <Text style={styles.rowValueBig}>{money(brokerRate)}</Text>
              </View>

              <View style={styles.rowBetween}>
                <Text style={styles.rowLabelBig}>Total Cost</Text>
                <Text style={styles.rowValueBig}>{money(totalCost)}</Text>
              </View>

              <View style={styles.rowBetween}>
                <Text style={styles.rowLabelBig}>Profit</Text>
                <Text style={[styles.rowValueBig, marginDollars >= 0 ? styles.goodText : styles.badText]}>{money(marginDollars)}</Text>
              </View>

              <View style={styles.divider} />

              <View style={styles.rowBetween}>
                <Text style={[styles.rowLabelBig, { fontWeight: '800' }]}>Margin</Text>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.rowValueBig, { fontWeight: '900' }]}>{money(marginDollars)}</Text>
                  <View style={[styles.pill, pillStyle]}>
                    <Text style={styles.pillText}>{Number.isFinite(marginPct) ? `${marginPct.toFixed(1)}%` : '—'}</Text>
                  </View>
                </View>
              </View>

              {lowMargin ? (
  
              <>
             <Text style={styles.warnText}>
             ⚠️ Low margin: below {MIN_MARGIN_PCT}%
             </Text>

             <Text style={styles.helperText}>
             Consider increasing broker rate or renegotiating carrier cost.
              </Text>
             </>
             ) : null}


              {/* ✅ Step 4.3 — Margin Guidance (AI suggestion) */}
              {marginFixLoading ? (
                <Text style={styles.helperText}>Calculating margin guidance…</Text>
              ) : marginFix ? (
                <View style={[styles.suggestionCard, lowMargin && styles.suggestionWarn]}>
                  <Text style={styles.suggestionTitle}>Margin Guidance</Text>

                  {!!marginFix.suggestion && (
                    <Text style={styles.suggestionText}>{marginFix.suggestion}</Text>
                  )}

                  <View style={styles.suggestionRow}>
                    <Text style={styles.suggestionLabel}>Target margin</Text>
                    <Text style={styles.suggestionValue}>
                      {marginFix.target_margin_pct != null ? `${Number(marginFix.target_margin_pct).toFixed(0)}%` : '—'}
                    </Text>
                  </View>

                  <View style={styles.suggestionRow}>
                    <Text style={styles.suggestionLabel}>Target broker rate</Text>
                    <Text style={styles.suggestionValue}>
                      {marginFix.target_broker_rate != null ? money(marginFix.target_broker_rate) : '—'}
                      {marginFix.broker_rate_delta != null ? ` (${money(marginFix.broker_rate_delta)})` : ''}
                    </Text>
                  </View>

                  <View style={styles.suggestionRow}>
                    <Text style={styles.suggestionLabel}>Target total cost</Text>
                    <Text style={styles.suggestionValue}>
                      {marginFix.target_total_cost != null ? money(marginFix.target_total_cost) : '—'}
                      {marginFix.cost_delta != null ? ` (${money(marginFix.cost_delta)})` : ''}
                    </Text>
                  </View>
                </View>
              ) : null}


              <View style={styles.divider} />

              <Text style={styles.rowLabel}>Pickup</Text>
              <Text style={styles.rowValue}>{load.pickup_date ? new Date(load.pickup_date).toLocaleDateString() : '—'}</Text>

              <Text style={styles.rowLabel}>Delivery</Text>
              <Text style={styles.rowValue}>{load.delivery_date ? new Date(load.delivery_date).toLocaleDateString() : '—'}</Text>

              <View style={styles.divider} />
              <TouchableOpacity style={styles.breakdownToggle} onPress={() => setShowBreakdown((v) => !v)}>
                <Text style={styles.breakdownToggleText}>{showBreakdown ? 'Hide cost breakdown' : 'Show cost breakdown'}</Text>
              </TouchableOpacity>

              {showBreakdown ? (
                <>
                  <Text style={styles.subTitle}>Cost Breakdown</Text>
                  <View style={styles.rowBetween}>
                    <Text style={styles.rowLabelBig}>Carrier Rate</Text>
                    <Text style={styles.rowValueBig}>{money(carrierRate)}</Text>
                  </View>
                  <View style={styles.rowBetween}>
                    <Text style={styles.rowLabelBig}>Fuel Cost</Text>
                    <Text style={styles.rowValueBig}>{money(fuelCost)}</Text>
                  </View>
                  <View style={styles.rowBetween}>
                    <Text style={styles.rowLabelBig}>Accessorials</Text>
                    <Text style={styles.rowValueBig}>{money(accessorials)}</Text>
                  </View>
                </>
              ) : null}
            </>
          ) : (
            <>
              <Text style={styles.rowLabel}>Broker Rate ($)</Text>
              <TextInput style={styles.input} value={editBrokerRate} onChangeText={setEditBrokerRate} keyboardType="decimal-pad" placeholder="0" />

              <Text style={styles.rowLabel}>Carrier Rate ($)</Text>
              <TextInput style={styles.input} value={editCarrierRate} onChangeText={setEditCarrierRate} keyboardType="decimal-pad" placeholder="0" />

              <Text style={styles.rowLabel}>Fuel Cost ($)</Text>
              <TextInput style={styles.input} value={editFuelCost} onChangeText={setEditFuelCost} keyboardType="decimal-pad" placeholder="0" />

              <Text style={styles.rowLabel}>Accessorials ($)</Text>
              <TextInput style={styles.input} value={editAccessorials} onChangeText={setEditAccessorials} keyboardType="decimal-pad" placeholder="0" />

              <Text style={styles.rowLabel}>Pickup Date (YYYY-MM-DD)</Text>
              <TextInput style={styles.input} value={editPickupDate} onChangeText={setEditPickupDate} placeholder="YYYY-MM-DD" autoCapitalize="none" />

              <Text style={styles.rowLabel}>Delivery Date (YYYY-MM-DD)</Text>
              <TextInput style={styles.input} value={editDeliveryDate} onChangeText={setEditDeliveryDate} placeholder="YYYY-MM-DD" autoCapitalize="none" />

              <View style={styles.footerRow}>
                <TouchableOpacity style={styles.cancelButton} onPress={cancelEditingFin} disabled={savingFin}>
                  <Text style={styles.cancelText}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.saveButton} onPress={saveFin} disabled={savingFin}>
                  <Text style={styles.saveText}>{savingFin ? 'Saving…' : 'Save Financials'}</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>

        {/* Documents */}
        <View style={styles.card}>
          <View style={styles.docsHeaderRow}>
            <Text style={styles.cardTitle}>Documents for this load</Text>
{canUploadDocs ? (
              <TouchableOpacity
                style={styles.addDocButton}
                onPress={() => {
                  setSelectedDocType(null);
                  openDocTypePicker();
                }}
              >
                <Text style={styles.addDocButtonText}>+ Add Document</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {docsLoading ? (
            <View style={styles.docsLoadingRow}>
              <ActivityIndicator size="small" />
            </View>
          ) : documents.length === 0 ? (
            <Text style={styles.emptyDocsText}>No documents linked to this load yet.</Text>
          ) : (
            documents.map((doc) => {
              const typeKey = (doc.type || '').toLowerCase();
              const label = TYPE_LABELS[typeKey] ?? 'Document';
              const created = doc.created_at ? new Date(doc.created_at) : null;
              const createdLabel = created ? created.toLocaleDateString() : '';

              return (
                <TouchableOpacity key={doc.id} style={styles.docRow} onPress={() => handleOpenDocument(doc)}>
                  <View style={styles.docRowHeader}>
                    <Text style={styles.docName} numberOfLines={1}>
                      {doc.name || 'Untitled document'}
                    </Text>
                    <View style={styles.typePill}>
                      <Text style={styles.typePillText}>{label}</Text>
                    </View>
                  </View>
                  {createdLabel ? <Text style={styles.docMeta}>Uploaded {createdLabel}</Text> : null}
                  {doc.notes ? (
                    <Text style={styles.docNotes} numberOfLines={1}>
                      {doc.notes}
                    </Text>
                  ) : null}
                </TouchableOpacity>
              );
            })
          )}
        </View>
      
  {/* =========================
      Timeline (Freight Memory)
      ========================= */}
  <View style={styles.card}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <Text style={styles.cardTitle}>Timeline</Text>
    </View>
    <Text style={styles.cardSubtitle}>
      The full history of this load: notes, docs, status changes, exceptions.
    </Text>
    {load?.id ? <TimelineList loadId={load.id} refreshToken={timelineRefreshToken} /> : null}
  </View>

      
          </>
        }
      />
    </View>

    {/* ✅ Document Type Picker (Carrier/Broker Upload) */}
    <Modal
      visible={showDocTypePicker}
      transparent
      animationType="fade"
      onRequestClose={() => setShowDocTypePicker(false)}
    >
      <View style={styles.modalBackdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => { setShowDocTypePicker(false); try { setUploadingDoc(false); } catch (e) {} }}
        />
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Select document type</Text>
          <Text style={styles.modalSub}>Choose what you’re uploading for this load.</Text>

          <ScrollView
            style={{ maxHeight: 360, marginTop: 12 }}
            contentContainerStyle={{ paddingBottom: 12 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {CARRIER_UPLOAD_DOC_TYPES.map((t) => {
              const active = selectedDocType === t.value;
              return (
                <TouchableOpacity
                  key={t.value}
                  style={[styles.docTypeRow, active && styles.docTypeRowActive]}
                  onPress={() => setSelectedDocType(t.value)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.docTypeText, active && styles.docTypeTextActive]}>{t.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <View style={styles.modalActions}>
            <TouchableOpacity
              style={styles.modalBtnGhost}
              onPress={() => { setShowDocTypePicker(false); try { setUploadingDoc(false); } catch (e) {} }}
              disabled={uploadingDoc}
            >
              <Text style={styles.modalBtnGhostText}>Cancel</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.modalBtnPrimary, (!selectedDocType || uploadingDoc) && { opacity: 0.5 }]}
              disabled={!selectedDocType || uploadingDoc}
              onPress={async () => { if (!selectedDocType) return;
                if (uploadingDoc || docPickerLockRef.current) return;
                docPickerLockRef.current = true;

                // Close the modal before launching the system document picker.
                // On iOS, calling the native picker while a Modal is animating can silently hang.
                setShowDocTypePicker(false);
                // Let the close animation + layout settle.
                await new Promise<void>((resolve) => InteractionManager.runAfterInteractions(() => resolve()));
                await new Promise((r) => setTimeout(r, 450));
try {
                  try {
                    await uploadDocumentForLoad({ loadId: rawId, docType: selectedDocType });
                    // AI memory snapshot after document upload
                    triggerAiBrief(`doc_upload:${selectedDocType}`);
                  } catch (e) {
                    // uploadDocumentForLoad already shows a user-facing Alert.
                    // Swallow here to prevent "Uncaught (in promise)" redbox.
                  }
                } finally {
                  docPickerLockRef.current = false;
                } }}
            >
              <Text style={styles.modalBtnPrimaryText}>
                {uploadingDoc ? 'Uploading…' : 'Continue'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f5f7' },

  // ✅ Guardrails
  guardCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
    backgroundColor: '#fff',
  },
  guardCardHard: { borderColor: '#b91c1c', backgroundColor: '#FDE8E8' },
  guardCardSoft: { borderColor: '#f59e0b', backgroundColor: '#FFF6E5' },
  guardTitle: { fontSize: 13, fontWeight: '900', color: '#111827' },
  guardItem: { marginTop: 4, fontSize: 12, fontWeight: '800', color: '#7f1d1d' },
  guardItemSoft: { marginTop: 4, fontSize: 12, fontWeight: '800', color: '#7c2d12' },
  guardHint: { marginTop: 8, fontSize: 12, color: '#111827' },
  screen: { flex: 1, backgroundColor: '#f5f5f7' },
  fullCenter: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  body: { flex: 1 },
  bodyContent: { paddingHorizontal: 16, paddingBottom: 28, paddingTop: 8 },

  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },

  cardSubtitle: {
  marginTop: 6,
  fontSize: 12,
  fontWeight: '800',
  opacity: 0.7,
},

// ✅ Compact card for top-of-screen sections (Lifecycle + Financials)
cardCompact: {
  backgroundColor: '#fff',
  borderRadius: 12,
  padding: 12,
  marginBottom: 10,
  borderWidth: 1,
  borderColor: '#e5e5ea',
},


  cardWarn: { borderColor: '#f59e0b' },

    whyBox: {
    marginTop: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    backgroundColor: '#fff',
    padding: 12,
  },
  whyTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 8,
  },
  whyEmpty: {
    fontSize: 13,
    color: '#6e6e73',
  },
  whyItem: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f2f2f7',
  },

  cardTitle: { fontSize: 16, fontWeight: '700', marginBottom: 8 },
cardTitleTight: { fontSize: 15, fontWeight: '800', marginBottom: 4, color: '#111827' },
rowValueTight: { fontSize: 13, color: '#111827', fontWeight: '600', marginTop: 2 },


  subTitle: { fontSize: 13, fontWeight: '800', marginTop: 10, marginBottom: 6, color: '#111827' },

  cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },

  rowLabel: { fontSize: 12, color: '#6b7280', marginTop: 6 },
  miniText: { fontSize: 12, color: '#6b7280' },
  rowValue: { fontSize: 14, color: '#111827', marginTop: 2 },

  goodText: { color: '#059669' },
  badText: { color: '#b91c1c' },

  statusRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 },
  statusChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#111827',
    paddingHorizontal: 12,
    paddingVertical: 4,
    backgroundColor: '#fff',
    marginRight: 8,
    marginBottom: 8,
  },
  statusChipActive: { backgroundColor: '#111827' },
  statusChipText: { fontSize: 13, color: '#111827' },
  statusChipTextActive: { color: '#fff', fontWeight: '600' },
  savingText: { marginTop: 6, fontSize: 12, color: '#6b7280' },

  selector: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d2d2d7',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#ffffff',
    marginTop: 4,
  },
  selectorText: { color: '#111827', flex: 1, marginRight: 10 },

  smallButton: { borderRadius: 999, backgroundColor: '#007aff', paddingVertical: 10, paddingHorizontal: 14 },
  smallButtonText: { color: '#fff', fontWeight: '600', fontSize: 12 },

  input: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d2d2d7',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#ffffff',
    marginTop: 6,
  },

  outlineButton: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#111827',
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#fff',
  },
  outlineButtonText: { fontSize: 12, fontWeight: '600', color: '#111827' },

  footerRow: { flexDirection: 'row', marginTop: 14 },
  cancelButton: {
    flex: 1,
    marginRight: 8,
    borderRadius: 999,
    backgroundColor: '#e5e5ea',
    paddingVertical: 10,
    alignItems: 'center',
  },
  cancelText: { color: '#3a3a3c', fontWeight: '600' },
  saveButton: { flex: 1, marginLeft: 8, borderRadius: 999, backgroundColor: '#007aff', paddingVertical: 10, alignItems: 'center' },
  saveText: { color: '#fff', fontWeight: '600' },

  docsHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  addDocButton: { borderRadius: 999, borderWidth: 1, borderColor: '#111827', paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#111827' },
  addDocButtonText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  docsLoadingRow: { marginTop: 8 },
  emptyDocsText: { fontSize: 13, color: '#6b7280', marginTop: 4 },

  docRow: { marginTop: 8, paddingVertical: 8, borderTopWidth: 0.5, borderTopColor: '#e5e5ea' },
  docRowHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  docName: { flex: 1, fontSize: 14, fontWeight: '600', marginRight: 8 },
  typePill: { borderRadius: 999, borderWidth: 1, borderColor: '#111827', paddingHorizontal: 10, paddingVertical: 3, backgroundColor: '#f9fafb' },
  typePillText: { fontSize: 11, fontWeight: '600', color: '#111827' },
  docMeta: { marginTop: 2, fontSize: 11, color: '#6b7280' },
  docNotes: { marginTop: 2, fontSize: 12, color: '#4b5563' },

  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  rowLabelBig: { fontSize: 13, color: '#6b7280' },
  rowValueBig: { fontSize: 14, color: '#111827', fontWeight: '700' },
  divider: { height: 1, backgroundColor: '#eee', marginVertical: 8 },

  pill: { marginTop: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pillGood: { backgroundColor: '#E7F8EE' },
  pillOk: { backgroundColor: '#FFF6E5' },
  pillBad: { backgroundColor: '#FDE8E8' },
  pillText: { fontSize: 12, fontWeight: '800', color: '#111827' },

  warnText: { marginTop: 10, fontSize: 12, color: '#b45309', fontWeight: '600' },

  helperText: {
  marginTop: 6,
  fontSize: 13,
  color: '#111827',
  },

  // ✅ Step 4.3 — Margin Guidance UI
  suggestionCard: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    backgroundColor: '#fff',
  },
  suggestionWarn: { borderColor: '#f59e0b', backgroundColor: '#FFF6E5' },
  suggestionTitle: { fontSize: 14, fontWeight: '800', color: '#111827' },
  suggestionText: { marginTop: 6, fontSize: 13, color: '#111827' },
  suggestionRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  suggestionLabel: { fontSize: 12, color: '#6b7280', fontWeight: '700' },
  suggestionValue: { fontSize: 12, color: '#111827', fontWeight: '800' },

  breakdownToggle: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d2d2d7',
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#fff',
    alignItems: 'center',
  },
  breakdownToggleText: { fontSize: 12, fontWeight: '700', color: '#111827' },

  timelineHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  emptyText: { marginTop: 8, fontSize: 13, color: '#6b7280' },
  eventRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 10 },
  eventDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#111827', marginTop: 4, marginRight: 10 },
  eventTitle: { fontSize: 13, fontWeight: '700', color: '#111827' },
  eventMeta: { marginTop: 2, fontSize: 11, color: '#6b7280' },

  suggestRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderTopWidth: 0.5, borderTopColor: '#e5e5ea' },
  suggestRowSelected: { backgroundColor: '#f9fafb', borderRadius: 10, paddingHorizontal: 10 },
  suggestTitle: { fontSize: 14, fontWeight: '700', color: '#111827' },
  suggestSub: { marginTop: 2, fontSize: 12, color: '#6b7280' },
  suggestMeta: { marginTop: 4, fontSize: 12, fontWeight: '700', color: '#111827' },

  checkPill: { borderRadius: 999, borderWidth: 1, borderColor: '#111827', paddingHorizontal: 10, paddingVertical: 4, backgroundColor: '#fff' },
  checkPillOn: { backgroundColor: '#111827' },
  checkText: { fontSize: 12, fontWeight: '700', color: '#111827' },
  checkTextOn: { color: '#fff' },

  bigButton: { marginTop: 10, borderRadius: 999, backgroundColor: '#007aff', paddingVertical: 12, alignItems: 'center' },
  bigButtonText: { color: '#fff', fontWeight: '800' },

  offerRow: { marginTop: 10, paddingTop: 10, borderTopWidth: 0.5, borderTopColor: '#e5e5ea' },
  offerTitle: { fontSize: 14, fontWeight: '800', color: '#111827' },
  offerMeta: { marginTop: 2, fontSize: 11, color: '#6b7280' },

  badge: { alignSelf: 'flex-start', marginTop: 6, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 11, fontWeight: '900', color: '#111827' },
  badgeGood: { backgroundColor: '#E7F8EE', borderColor: '#059669', borderWidth: 1 },
  badgeWarn: { backgroundColor: '#FFF6E5', borderColor: '#f59e0b', borderWidth: 1 },
  badgeBad: { backgroundColor: '#FDE8E8', borderColor: '#b91c1c', borderWidth: 1 },

  badgePending: { backgroundColor: '#FFF6E5' },
  badgeYes: { backgroundColor: '#E7F8EE' },
  badgeNo: { backgroundColor: '#FDE8E8' },
  badgeCall: { backgroundColor: '#E5F0FF' },
  badgeBooked: { backgroundColor: '#E7F8EE' },

  offerBtns: { flexDirection: 'row', marginTop: 10 },
  miniBtn: { borderRadius: 999, borderWidth: 1, borderColor: '#111827', paddingHorizontal: 10, paddingVertical: 6, marginRight: 8 },
  miniBtnText: { fontSize: 12, fontWeight: '800', color: '#111827' },

  checkRow: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    backgroundColor: '#fff',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  checkRowOn: { backgroundColor: '#f9fafb' },
  checkBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#111827',
    textAlign: 'center',
    textAlignVertical: 'center',
    fontWeight: '900',
  },
  checkBoxOn: { backgroundColor: '#111827', color: '#fff', overflow: 'hidden' },
  checkLabel: { fontWeight: '800', color: '#111827' },
  checkHint: { marginTop: 2, color: '#6b7280', fontSize: 12 },

  // ✅ PHASE 1: Lifecycle UI
  lifecycleTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  healthRow: { marginTop: 10 },
  healthPill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1 },
  healthPillGood: { backgroundColor: '#E7F8EE', borderColor: '#059669' },
  healthPillWarn: { backgroundColor: '#FFF6E5', borderColor: '#f59e0b' },
  healthPillBad: { backgroundColor: '#FDE8E8', borderColor: '#b91c1c' },
  healthPillText: { fontSize: 12, fontWeight: '800', color: '#111827' },
  healthHint: { marginTop: 6, fontSize: 12, color: '#6b7280' },

  healthSubText: { marginTop: 6, fontSize: 12, color: '#111827' },
  lifecycleBtnsRow: { flexDirection: 'row', marginTop: 10 },
  bigButtonDark: {
    flex: 1,
    borderRadius: 999,
    backgroundColor: '#111827',
    paddingVertical: 12,
    alignItems: 'center',
    marginRight: 8,
  },
  bigButtonDarkText: { color: '#fff', fontWeight: '900' },
  bigButtonOutline: {
    flex: 1,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#111827',
    backgroundColor: '#fff',
    paddingVertical: 12,
    alignItems: 'center',
    marginLeft: 8,
  },
  bigButtonOutlineText: { color: '#111827', fontWeight: '900' },

  statusPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  statusPillNeutral: { backgroundColor: '#eef2ff' },
  statusPillWarn: { backgroundColor: '#fff6e5' },
  statusPillGood: { backgroundColor: '#e7f8ee' },
  statusPillBad: { backgroundColor: '#fde8e8' },
  statusPillText: { fontSize: 12, fontWeight: '900', color: '#111827' },

  milestoneRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  milestoneKey: { fontSize: 12, fontWeight: '800', color: '#6b7280' },
  milestoneVal: { fontSize: 12, fontWeight: '700', color: '#111827' },

  // ✅ PHASE 1 #2D: trust + compliance UI
  trustBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  trustBadgeText: { fontSize: 11, fontWeight: '900', color: '#111827' },

  trustPillNeutral: { backgroundColor: '#eef2ff' },
  trustPillWarn: { backgroundColor: '#fff6e5' },
  trustPillGood: { backgroundColor: '#e7f8ee' },
  trustPillBad: { backgroundColor: '#fde8e8' },

  trustInlinePill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#e5e5ea',
  },
  trustInlineText: { fontSize: 11, fontWeight: '900', color: '#111827' },

  complianceBox: {
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    backgroundColor: '#f9fafb',
    padding: 10,
  },
  complianceTitle: { fontSize: 12, fontWeight: '900', color: '#111827' },
  complianceMeta: { marginTop: 6, fontSize: 12, color: '#374151', fontWeight: '600' },

  // ✅ PHASE 2: Recommended UI
  recRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 0.5,
    borderTopColor: '#e5e5ea',
  },
  recTitle: { fontSize: 14, fontWeight: '900', color: '#111827' },
  recMeta: { marginTop: 2, fontSize: 12, color: '#6b7280', fontWeight: '700' },
  recReasons: { marginTop: 6, fontSize: 12, color: '#111827' },

  assignBtn: {
    borderRadius: 999,
    backgroundColor: '#111827',
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  assignBtnText: { color: '#fff', fontWeight: '900', fontSize: 12 },


  // ✅ Load Intelligence Panel
  liCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e5e5ea',
    backgroundColor: '#fff',
    padding: 12,
    marginBottom: 12,
  },
  liHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  liTitle: { fontSize: 14, fontWeight: '900', color: '#111827' },
  liSub: { marginTop: 2, fontSize: 12, color: '#6b7280' },
  liBadge: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  liBadgeText: { color: '#fff', fontWeight: '900', fontSize: 12 },

  liGrid: { marginTop: 10, flexDirection: 'row', gap: 10 },
  liStat: { flex: 1, borderRadius: 12, backgroundColor: '#F5F5F7', padding: 10 },
  liStatLabel: { fontSize: 11, color: '#6b7280', fontWeight: '800' },
  liStatValue: { marginTop: 4, fontSize: 13, color: '#111827', fontWeight: '900' },

  liRow: { marginTop: 10, flexDirection: 'row', alignItems: 'center' },
  liRowLabel: { fontSize: 12, fontWeight: '900', color: '#111827', width: 44 },
  liChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, flex: 1 },
  liChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  liChipOn: { backgroundColor: '#E7F8EE', borderColor: '#059669' },
  liChipOff: { backgroundColor: '#F3F4F6', borderColor: '#9CA3AF' },
  liChipText: { fontSize: 11, fontWeight: '900', color: '#111827' },

  liActions: { marginTop: 10, gap: 6 },
  liAction: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1 },
  liActionText: { fontSize: 12, color: '#111827', fontWeight: '700' },
  liActionGood: { backgroundColor: '#E7F8EE', borderColor: '#059669' },
  liActionWarn: { backgroundColor: '#FFF6E5', borderColor: '#f59e0b' },
  liActionBad: { backgroundColor: '#FDE8E8', borderColor: '#b91c1c' },

  liButtons: { marginTop: 10, flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  liBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, backgroundColor: '#111827' },
  liBtnText: { color: '#fff', fontWeight: '900', fontSize: 12 },
  liBtnOutline: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#111827' },
  liBtnOutlineText: { color: '#111827' },

  liFoot: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#e5e5ea' },
  liFootTitle: { fontSize: 12, fontWeight: '900', color: '#111827' },
  liFootText: { marginTop: 4, fontSize: 12, color: '#111827' },

  // ✅ Upload doc type modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
  },
  modalTitle: { fontSize: 18, fontWeight: '900', color: '#111827' },
  modalSub: { marginTop: 4, fontSize: 12, color: '#6b7280' },

  docTypeRow: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    marginBottom: 10,
    backgroundColor: '#fff',
  },
  docTypeRowActive: { borderColor: '#111827', backgroundColor: '#f9fafb' },
  docTypeText: { fontWeight: '800', color: '#111827' },
  docTypeTextActive: { fontWeight: '900' },

  modalActions: { marginTop: 12, flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  modalBtnGhost: { paddingVertical: 10, paddingHorizontal: 14 },
  modalBtnGhostText: { fontWeight: '900', color: '#111827' },
  modalBtnPrimary: {
    backgroundColor: '#111827',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  modalBtnPrimaryText: { color: '#fff', fontWeight: '900' },

  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  contactName: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  contactSub: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 12,
    marginTop: 2,
  },
  pillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  pillBtnText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  helperTextSmall: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 12,
    marginTop: 10,
  },


  // ✅ PHASE 7C: Top contact callout styles
  topContactCallout: {
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    backgroundColor: '#F9FAFB',
    marginBottom: 10,
  },
  topContactTitle: {
    fontWeight: '800',
    color: '#111827',
    marginBottom: 4,
  },
  topContactBody: {
    color: '#374151',
    fontWeight: '600',
  },


  // ✅ Phase 11 Step 4 — Action Queue styles
  actionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e5e7eb',
  },
  actionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#111827',
  },
  actionReason: {
    marginTop: 4,
    fontSize: 12,
    color: '#374151',
  },
  actionMeta: {
    marginTop: 6,
    fontSize: 11,
    color: '#6b7280',
  },
  resolveBtn: {
    backgroundColor: '#eef2ff',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignSelf: 'flex-start',
  },
  resolveBtnText: {
    color: '#1d4ed8',
    fontWeight: '700',
    fontSize: 12,
  },

});



// =====================
// A2 — "Why this carrier?" UI helpers
// =====================

const WhyThisCarrier = ({ reasons }: { reasons?: string[] | null }) => {
  if (!reasons || !reasons.length) {
    return (
      <View style={styles.whyBox}>
        <Text style={styles.whyTitle}>Why this carrier?</Text>
        <Text style={styles.whyEmpty}>Score-based recommendation</Text>
      </View>
    );
  }
  return (
    <View style={styles.whyBox}>
      <Text style={styles.whyTitle}>Why this carrier?</Text>
      {reasons.slice(0, 8).map((r, idx) => (
        <Text key={`${idx}-${r}`} style={styles.whyItem}>
          • {r}
        </Text>
      ))}
    </View>
  );
};

