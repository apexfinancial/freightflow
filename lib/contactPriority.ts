// lib/contactPriority.ts
export type RoleCategory =
  | "dispatch"
  | "operations"
  | "billing"
  | "claims"
  | "safety"
  | "management"
  | "other"
  | string;

export type KeyContact = {
  id: string;
  name?: string | null;
  contact_name?: string | null;

  phone?: string | null;
  email?: string | null;

  role_category?: RoleCategory | null;
  after_hours?: boolean | null;

  // optional fields your table may have
  title?: string | null;
  notes?: string | null;
};

export type ContactPriorityOptions = {
  /** When true, after_hours contacts get bumped to the top. */
  preferAfterHours?: boolean;
  /** Role ranking from highest priority to lowest. */
  rolePriority?: RoleCategory[];
};

const DEFAULT_ROLE_PRIORITY: RoleCategory[] = [
  "dispatch",
  "operations",
  "management",
  "safety",
  "claims",
  "billing",
  "other",
];

export function isAfterHoursLocalNow(opts?: {
  /** 0-23 */
  startHour?: number;
  /** 0-23 */
  endHour?: number;
  /** 0-6 (Sun-Sat) */
  weekendDays?: number[];
}): boolean {
  const startHour = opts?.startHour ?? 8;
  const endHour = opts?.endHour ?? 18;
  const weekendDays = opts?.weekendDays ?? [0, 6];

  const now = new Date();
  const day = now.getDay();
  const hour = now.getHours();

  const isWeekend = weekendDays.includes(day);
  const isOutsideHours = hour < startHour || hour >= endHour;

  return isWeekend || isOutsideHours;
}

export function sortKeyContacts(
  contacts: KeyContact[],
  options?: ContactPriorityOptions
): KeyContact[] {
  const preferAfterHours = options?.preferAfterHours ?? false;
  const rolePriority = options?.rolePriority ?? DEFAULT_ROLE_PRIORITY;

  const roleScore = (rc?: RoleCategory | null) => {
    if (!rc) return 999;
    const idx = rolePriority.findIndex(
      (x) => String(x).toLowerCase() === String(rc).toLowerCase()
    );
    return idx === -1 ? 999 : idx;
  };

  const afterHoursScore = (c: KeyContact) => (c.after_hours ? 0 : 1);

  return [...contacts].sort((a, b) => {
    // 1) If preferAfterHours, bump after_hours contacts first
    if (preferAfterHours) {
      const ah = afterHoursScore(a) - afterHoursScore(b);
      if (ah !== 0) return ah;
    }

    // 2) Role-based priority
    const r = roleScore(a.role_category) - roleScore(b.role_category);
    if (r !== 0) return r;

    // 3) Contact completeness (phone/email)
    const aHas = (a.phone ? 1 : 0) + (a.email ? 1 : 0);
    const bHas = (b.phone ? 1 : 0) + (b.email ? 1 : 0);
    if (aHas !== bHas) return bHas - aHas;

    // 4) Stable fallback by name/id
    const an = (a.name ?? a.contact_name ?? "").toLowerCase();
    const bn = (b.name ?? b.contact_name ?? "").toLowerCase();
    if (an !== bn) return an.localeCompare(bn);

    return String(a.id).localeCompare(String(b.id));
  });
}

export function pickTopKeyContact(
  contacts: KeyContact[],
  options?: ContactPriorityOptions
): KeyContact | null {
  const sorted = sortKeyContacts(contacts, options);
  return sorted[0] ?? null;
}
