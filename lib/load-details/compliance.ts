import { Alert } from 'react-native';

export type CarrierCompliance = {
  carrier_id: string;
  score?: number | null;
  grade?: string | null;
  docs_check_supported?: boolean;
  has_w9?: boolean | null;
  has_insurance?: boolean | null;
  has_rate_agreement?: boolean | null;
  has_carrier_packet?: boolean | null;
};

export type RouteGuardRow = {
  guard_key?: string | null;
  severity?: string | null;
  message?: string | null;
  blocked?: boolean | null;
  requires_ack?: boolean | null;
};

export const buildComplianceWarnings = (c?: CarrierCompliance | null) => {
  const warnings: string[] = [];
  if (!c) return warnings;

  const s = Number((c as any).score ?? NaN);
  if (Number.isFinite(s)) {
    if (s < 65) warnings.push(`Low trust score (${s}). Consider verifying compliance before booking.`);
    else if (s < 85) warnings.push(`Moderate trust score (${s}). Review compliance docs before booking.`);
  }

  if (c.docs_check_supported) {
    if (c.has_w9 === false) warnings.push('Missing W9 on file.');
    if (c.has_insurance === false) warnings.push('Missing insurance/COI on file.');
    if (c.has_rate_agreement === false) warnings.push('Missing carrier rate agreement on file.');
    if (c.has_carrier_packet === false) warnings.push('Missing carrier packet on file.');
  }

  return warnings;
};

export const guardCarrierAction = async (opts: {
  carrierId: string | null;
  title: string;
  isUuid: (v: string) => boolean;
  ensureCompliance: (carrierId: string) => Promise<CarrierCompliance | null>;
  ensureRouteGuards: (carrierId: string) => Promise<RouteGuardRow[] | null>;
  onProceed: () => void | Promise<void>;
}) => {
  const cid = opts.carrierId ? String(opts.carrierId) : '';
  if (!cid || !opts.isUuid(cid)) {
    await opts.onProceed();
    return;
  }

  const compliance = await opts.ensureCompliance(cid);
  // also prefetch route guards (non-blocking; used elsewhere in UI too)
  try { await opts.ensureRouteGuards(cid); } catch {}

  const warnings = buildComplianceWarnings(compliance ?? null);
  if (warnings.length === 0) {
    await opts.onProceed();
    return;
  }

  const detail = warnings.map((w) => `• ${w}`).join('\n');
  Alert.alert(
    opts.title,
    `${detail}\n\nProceed anyway?`,
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Proceed',
        style: 'default',
        onPress: () => {
          Promise.resolve(opts.onProceed()).catch(() => {});
        },
      },
    ],
    { cancelable: true }
  );
};
