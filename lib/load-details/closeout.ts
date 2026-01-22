import { Alert } from 'react-native';

export type CloseoutAction = 'deliver' | 'invoice' | 'pay';
export type ActionGate = { allowed: true } | { allowed: false; reason: string };
export type DocFlagsLike =
  | { has_pod?: boolean | null; has_rate_con?: boolean | null; has_invoice?: boolean | null }
  | null
  | undefined;

export const gateCloseoutAction = (docFlags: DocFlagsLike, action: CloseoutAction): ActionGate => {
  const has_pod = !!(docFlags as any)?.has_pod;
  const has_ratecon = !!(docFlags as any)?.has_rate_con;
  const has_invoice = !!(docFlags as any)?.has_invoice;

  if (action === 'deliver' && !has_pod) return { allowed: false, reason: 'POD is required before marking Delivered.' };
  if (action === 'invoice' && !has_ratecon) return { allowed: false, reason: 'Rate Confirmation is required before invoicing.' };
  if (action === 'pay' && (!has_invoice || !has_pod)) return { allowed: false, reason: 'Invoice and POD are required before paying carrier.' };
  return { allowed: true };
};

export const runCloseoutAction = async (opts: {
  docFlags: DocFlagsLike;
  action: CloseoutAction;
  updateStatus: (nextStatus: string) => Promise<void>;
}) => {
  const gate = gateCloseoutAction(opts.docFlags, opts.action);
  if (!gate.allowed) {
    Alert.alert('Action blocked', gate.reason);
    return;
  }
  const nextStatus = opts.action === 'deliver' ? 'delivered' : opts.action === 'invoice' ? 'invoiced' : 'paid';
  await opts.updateStatus(nextStatus);
};

export type NextActionKey =
  | 'upload_pod'
  | 'mark_delivered'
  | 'upload_ratecon'
  | 'upload_invoice'
  | 'invoice_shipper'
  | 'pay_carrier'
  | null;

export type NextAction = {
  key: NextActionKey;
  title: string;
  cta: string;
  reason: string;
  details?: string[];
  disabled?: boolean;
  disabledReason?: string;
};

export const getNextBestAction = (opts: {
  loadStatusRaw: any;
  normalizeStatus: (v: any) => string;
  docFlags: DocFlagsLike;
  gateCloseout: (action: CloseoutAction) => ActionGate;
}): NextAction | null => {
  const status = opts.normalizeStatus(opts.loadStatusRaw);
  const hasPod = !!(opts.docFlags as any)?.has_pod;
  const hasRateCon = !!(opts.docFlags as any)?.has_rate_con;
  const hasInvoice = !!(opts.docFlags as any)?.has_invoice;

  if (status === 'DELIVERED' && !hasPod) {
    return { key: 'upload_pod', title: 'Upload POD', cta: 'Upload POD', reason: 'Delivery is complete but POD is missing.', details: ['Status is Delivered.', 'POD document flag is missing.', 'Upload POD to unblock closeout actions.'] };
  }

  if (hasPod && !['DELIVERED','INVOICED','PAID'].includes(status)) {
    const gate = opts.gateCloseout('deliver');
    return gate.allowed
      ? { key: 'mark_delivered', title: 'Mark Delivered', cta: 'Mark Delivered', reason: 'POD uploaded — ready to mark Delivered.', details: ['POD is on file.', 'Load is not marked Delivered yet.', 'Mark Delivered to unlock invoicing.'] }
      : { key: 'mark_delivered', title: 'Mark Delivered', cta: 'Mark Delivered', reason: 'Ready when requirements are met.', disabled: true, disabledReason: (gate as any).reason };
  }

  if (!hasRateCon && ['COVERED','DISPATCHED','IN_TRANSIT','DELIVERED','INVOICED','PAID'].includes(status)) {
    return { key: 'upload_ratecon', title: 'Upload Rate Confirmation', cta: 'Upload Rate Con', reason: 'Rate Confirmation is missing — add it now to stay ahead of invoicing and closeout.', details: ['Rate Confirmation is missing.', 'Load is already moving through lifecycle.', 'Upload Rate Con to stay ahead of invoicing.'] };
  }

  if (status === 'DELIVERED' && hasRateCon) {
    const gate = opts.gateCloseout('invoice');
    return gate.allowed
      ? { key: 'invoice_shipper', title: 'Invoice Shipper', cta: 'Invoice Shipper', reason: 'Delivery confirmed and Rate Con on file.', details: ['Delivery is confirmed and Rate Con is on file.', 'Invoice action passes closeout gates.', 'Invoicing advances the closeout workflow.'] }
      : { key: 'invoice_shipper', title: 'Invoice Shipper', cta: 'Invoice Shipper', reason: 'Ready when requirements are met.', disabled: true, disabledReason: (gate as any).reason };
  }

  if (status === 'INVOICED' && !hasInvoice) {
    return { key: 'upload_invoice', title: 'Upload Carrier Invoice', cta: 'Upload Invoice', reason: 'Carrier invoice is missing — upload it to proceed to payment.', details: ['Status is Invoiced but invoice file is missing.', 'Upload Invoice for a complete audit trail.', 'Required before paying carrier.'] };
  }

  if (status === 'INVOICED' && hasInvoice && hasPod) {
    const gate = opts.gateCloseout('pay');
    return gate.allowed
      ? { key: 'pay_carrier', title: 'Pay Carrier', cta: 'Pay Carrier', reason: 'Invoice and POD received.', details: ['Invoice and POD are on file.', 'Pay action passes closeout gates.', 'Completes closeout.'] }
      : { key: 'pay_carrier', title: 'Pay Carrier', cta: 'Pay Carrier', reason: 'Ready when requirements are met.', disabled: true, disabledReason: (gate as any).reason };
  }

  return null;
};

export const runNextBestAction = async (opts: {
  action: NextActionKey;
  loadStatusRaw: any;
  normalizeStatus: (v: any) => string;
  docFlags: DocFlagsLike;
  logEvent?: (type: string, message: string, payload?: any) => Promise<void> | void;
  setSelectedDocType: (t: string) => void;
  setShowDocTypePicker: (v: boolean) => void;
  runCloseout: (action: CloseoutAction) => Promise<void>;
  gateCloseout: (action: CloseoutAction) => ActionGate;
}) => {
  if (!opts.action) return;

  try {
    if (opts.logEvent) {
      await opts.logEvent('next_action', `Next action clicked: ${opts.action}`, {
        action: opts.action,
        status: opts.normalizeStatus(opts.loadStatusRaw),
        has_pod: !!(opts.docFlags as any)?.has_pod,
        has_rate_con: !!(opts.docFlags as any)?.has_rate_con,
        has_invoice: !!(opts.docFlags as any)?.has_invoice,
      });
    }
  } catch {}

  switch (opts.action) {
    case 'upload_pod':
      opts.setSelectedDocType('pod'); opts.setShowDocTypePicker(true); return;
    case 'upload_ratecon':
      opts.setSelectedDocType('rate_con'); opts.setShowDocTypePicker(true); return;
    case 'upload_invoice':
      opts.setSelectedDocType('invoice'); opts.setShowDocTypePicker(true); return;
    case 'mark_delivered': {
      const gate = opts.gateCloseout('deliver');
      if (!gate.allowed) { Alert.alert('Action blocked', (gate as any).reason); return; }
      await opts.runCloseout('deliver'); return;
    }
    case 'invoice_shipper': {
      const gate = opts.gateCloseout('invoice');
      if (!gate.allowed) { Alert.alert('Action blocked', (gate as any).reason); return; }
      await opts.runCloseout('invoice'); return;
    }
    case 'pay_carrier': {
      const gate = opts.gateCloseout('pay');
      if (!gate.allowed) { Alert.alert('Action blocked', (gate as any).reason); return; }
      await opts.runCloseout('pay'); return;
    }
    default:
      return;
  }
};
