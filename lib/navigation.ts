// lib/navigation.ts
// Centralized route constants + safe helpers to avoid typos/regressions.
// Keep ALL route strings here. Use these helpers instead of hardcoding paths.

export type AppRole =
  | 'broker'
  | 'admin'
  | 'dispatcher'
  | 'carrier'
  | 'carrier_user'
  | 'shipper'
  | 'shipper_user'
  | string
  | null
  | undefined;

export const ROUTES = {
  boot: '/boot',
  login: '/login',
  signUp: '/sign-up',

  // Broker (tabs)
  brokerHome: '/(tabs)/loads',

  // Carrier + Shipper homes
  carrierHome: '/(carrier)/home',
  shipperHome: '/(shipper)/loads',

  // Auth
  claimCode: '/auth/claim-code',
} as const;

type RouterLike = { replace: (href: any) => void; push?: (href: any) => void };

export function routeToBoot(router: RouterLike) {
  router.replace(ROUTES.boot);
}

export function routeToLogin(router: RouterLike) {
  router.replace(ROUTES.login);
}

export function routeToHomeByRole(router: RouterLike, role: AppRole) {
  const r = (role ?? '').toString();

  // Broker/admin/dispatcher -> tabs
  if (r === 'broker' || r === 'admin' || r === 'dispatcher') {
    router.replace(ROUTES.brokerHome);
    return;
  }

  // Carrier variants
  if (r === 'carrier' || r === 'carrier_user') {
    router.replace(ROUTES.carrierHome);
    return;
  }

  // Shipper variants
  if (r === 'shipper' || r === 'shipper_user') {
    router.replace(ROUTES.shipperHome);
    return;
  }

  // Fallback -> broker tabs (keeps app usable)
  router.replace(ROUTES.brokerHome);
}

export function routeToClaimCode(router: RouterLike, role: 'carrier' | 'shipper') {
  router.replace({ pathname: ROUTES.claimCode, params: { role } });
}
