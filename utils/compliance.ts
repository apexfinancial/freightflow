// utils/compliance.ts
// Centralized compliance rules for load closeout actions.
// Keep this file dependency-free so it can be reused across screens.

export type RequiredDoc = 'pod' | 'rate_con' | 'invoice';
export type CloseoutAction = 'deliver' | 'invoice' | 'pay';

export type CloseoutGate =
  | { allowed: true }
  | { allowed: false; reason: string; requiredDocs: RequiredDoc[] };

type DocFlagsLike = {
  has_pod?: boolean | null;
  has_rate_con?: boolean | null;
  has_invoice?: boolean | null;
} | null | undefined;

export function gateCloseoutActionV2(action: CloseoutAction, docFlags: DocFlagsLike): CloseoutGate {
  const has_pod = !!(docFlags as any)?.has_pod;
  const has_ratecon = !!(docFlags as any)?.has_rate_con;
  const has_invoice = !!(docFlags as any)?.has_invoice;

  if (action === 'deliver' && !has_pod) {
    return { allowed: false, reason: 'POD is required before marking Delivered.', requiredDocs: ['pod'] };
  }
  if (action === 'invoice' && !has_ratecon) {
    return {
      allowed: false,
      reason: 'Rate Confirmation is required before invoicing.',
      requiredDocs: ['rate_con'],
    };
  }
  if (action === 'pay' && (!has_invoice || !has_pod)) {
    const missing: RequiredDoc[] = [];
    if (!has_invoice) missing.push('invoice');
    if (!has_pod) missing.push('pod');
    return {
      allowed: false,
      reason: 'Invoice and POD are required before paying carrier.',
      requiredDocs: missing,
    };
  }
  return { allowed: true };
}
