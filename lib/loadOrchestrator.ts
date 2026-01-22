// lib/loadOrchestrator.ts
export type AppRole = "broker" | "carrier" | "shipper";

export type LoadStatusBucket =
  | "draft"
  | "posted"
  | "covered"
  | "in_transit"
  | "delivered"
  | "invoicing"
  | "closed"
  | "unknown";

export type Severity = "info" | "warn" | "block";

export type Blocker = {
  key: string;
  title: string;
  detail?: string;
  roleResponsible: AppRole;
  severity: Severity; // "block" = cannot proceed
};

export type AllowedAction = {
  key: string;
  label: string;
  role: AppRole;
  blockedBy?: string[]; // blocker keys that prevent this action
};

export type NextAction = {
  key: string;
  label: string;
  role: AppRole;
};

export type LoadLike = {
  id: string;
  status?: string | null;
  carrier_id?: string | null;
  shipper_id?: string | null;
  tracking_enabled?: boolean | null;
  delivered_at?: string | null;
  invoiced_at?: string | null;
  paid_at?: string | null;
};

export type LoadDocFlagsLike = {
  load_id?: string | null;
  has_pod?: boolean | null;
  has_invoice?: boolean | null;
  has_rate_con?: boolean | null;
  has_bol?: boolean | null;
};

export type OrchestratorInput = {
  load: LoadLike;
  docFlags?: LoadDocFlagsLike | null;
  role: AppRole;
};

export type OrchestratorOutput = {
  statusBucket: LoadStatusBucket;
  blockers: Blocker[];
  allowedActions: AllowedAction[];
  nextRequiredAction: NextAction | null;
  can: (actionKey: string) => boolean;
  missingDocs: string[]; // normalized doc types: ["pod", "invoice", ...]
};

/**
 * Tune these rules as your business logic evolves.
 * This is intentionally simple + explicit.
 */
const DOC_RULES_BY_BUCKET: Record<LoadStatusBucket, string[]> = {
  draft: [],
  posted: [],
  covered: ["rate_con"], // once covered, we expect rate con uploaded
  in_transit: ["rate_con", "bol"], // often want BOL + rate con while in transit
  delivered: ["pod", "invoice", "rate_con"], // core closeout set
  invoicing: ["pod", "invoice", "rate_con"], // same
  closed: ["pod", "invoice", "rate_con"], // keep requirements consistent
  unknown: [],
};

function normalizeStatusBucket(load: LoadLike): LoadStatusBucket {
  // Prefer timestamps when available (more reliable than status strings)
  if (load.paid_at) return "closed";
  if (load.invoiced_at) return "invoicing";
  if (load.delivered_at) return "delivered";

  const s = (load.status ?? "").toLowerCase().trim();

  if (!s) return "unknown";
  if (["draft"].includes(s)) return "draft";
  if (["posted", "available"].includes(s)) return "posted";
  if (["covered", "assigned"].includes(s)) return "covered";
  if (["in_transit", "in transit", "dispatched", "enroute", "en_route"].includes(s))
    return "in_transit";
  if (["delivered"].includes(s)) return "delivered";
  if (["invoicing", "invoice", "invoiced"].includes(s)) return "invoicing";
  if (["closed", "paid"].includes(s)) return "closed";

  return "unknown";
}

function computeMissingDocs(bucket: LoadStatusBucket, docFlags?: LoadDocFlagsLike | null): string[] {
  const required = DOC_RULES_BY_BUCKET[bucket] ?? [];
  if (required.length === 0) return [];

  const has = {
    pod: !!docFlags?.has_pod,
    invoice: !!docFlags?.has_invoice,
    rate_con: !!docFlags?.has_rate_con,
    bol: !!docFlags?.has_bol,
  };

  return required.filter((t) => !has[t as keyof typeof has]);
}

function makeBlockers(input: OrchestratorInput, bucket: LoadStatusBucket, missingDocs: string[]): Blocker[] {
  const blockers: Blocker[] = [];

  // 1) Missing docs blockers
  if (missingDocs.length > 0) {
    blockers.push({
      key: "missing_required_docs",
      title: "Missing required documents",
      detail: `Missing: ${missingDocs.map(prettyDoc).join(", ")}`,
      roleResponsible: "carrier", // usually carrier uploads, broker can override later
      severity: "block",
    });
  }

  // 2) Carrier not assigned (if you require carrier once posted/covered)
  if ((bucket === "covered" || bucket === "in_transit" || bucket === "delivered" || bucket === "invoicing" || bucket === "closed")
      && !input.load.carrier_id) {
    blockers.push({
      key: "no_carrier_assigned",
      title: "No carrier assigned",
      detail: "Assign a carrier before dispatch / delivery workflow.",
      roleResponsible: "broker",
      severity: "block",
    });
  }

  // 3) Tracking recommended/required (optional)
  if ((bucket === "in_transit") && input.load.tracking_enabled === false) {
    blockers.push({
      key: "tracking_disabled",
      title: "Tracking is disabled",
      detail: "Enable tracking for in-transit visibility.",
      roleResponsible: "broker",
      severity: "warn",
    });
  }

  return blockers;
}

function makeAllowedActions(bucket: LoadStatusBucket, missingDocs: string[]): AllowedAction[] {
  const actions: AllowedAction[] = [];

  // Broker actions
  actions.push({ key: "edit_load", label: "Edit load", role: "broker" });
  actions.push({ key: "assign_carrier", label: "Assign carrier", role: "broker" });
  actions.push({ key: "enable_tracking", label: "Enable tracking", role: "broker" });

  // Carrier actions
  actions.push({
    key: "upload_docs",
    label: "Upload documents",
    role: "carrier",
  });

  // Closeout / financial actions (blocked if missing docs)
  actions.push({
    key: "mark_delivered",
    label: "Mark delivered",
    role: "carrier",
    blockedBy: ["no_carrier_assigned"], // doc rules depend on bucket
  });

  actions.push({
    key: "submit_invoice",
    label: "Submit invoice",
    role: "carrier",
    blockedBy: ["missing_required_docs"],
  });

  actions.push({
    key: "close_load",
    label: "Close load",
    role: "broker",
    blockedBy: ["missing_required_docs", "no_carrier_assigned"],
  });

  // You can tighten per-bucket action availability later.
  return actions;
}

function pickNextAction(role: AppRole, bucket: LoadStatusBucket, missingDocs: string[], blockers: Blocker[]): NextAction | null {
  // Hard priority: clear blockers
  const hasMissingDocsBlock = blockers.some((b) => b.key === "missing_required_docs" && b.severity === "block");

  if (hasMissingDocsBlock) {
    return {
      key: "upload_docs",
      label: `Upload missing docs (${missingDocs.map(prettyDoc).join(", ")})`,
      role: "carrier",
    };
  }

  // Next best actions by bucket
  if (bucket === "posted") return { key: "assign_carrier", label: "Assign carrier", role: "broker" };
  if (bucket === "covered") return { key: "enable_tracking", label: "Enable tracking", role: "broker" };
  if (bucket === "in_transit") return { key: "upload_docs", label: "Upload documents", role: "carrier" };
  if (bucket === "delivered") return { key: "submit_invoice", label: "Submit invoice", role: "carrier" };

  return null;
}

export function orchestrateLoad(input: OrchestratorInput): OrchestratorOutput {
  const statusBucket = normalizeStatusBucket(input.load);
  const missingDocs = computeMissingDocs(statusBucket, input.docFlags);
  const blockers = makeBlockers(input, statusBucket, missingDocs);
  const allowedActions = makeAllowedActions(statusBucket, missingDocs);

  const can = (actionKey: string) => {
    const action = allowedActions.find((a) => a.key === actionKey);
    if (!action) return false;
    const blockedBy = action.blockedBy ?? [];
    const blockingKeys = new Set(blockers.filter((b) => b.severity === "block").map((b) => b.key));
    return blockedBy.every((k) => !blockingKeys.has(k));
  };

  const nextRequiredAction = pickNextAction(input.role, statusBucket, missingDocs, blockers);

  return {
    statusBucket,
    blockers,
    allowedActions,
    nextRequiredAction,
    can,
    missingDocs,
  };
}

export function prettyDoc(docType: string): string {
  switch (docType) {
    case "pod":
      return "POD";
    case "invoice":
      return "Invoice";
    case "rate_con":
      return "Rate Confirmation";
    case "bol":
      return "BOL";
    default:
      return docType;
  }
}
