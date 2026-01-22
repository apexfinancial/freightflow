import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

type AnyObj = Record<string, any>;

export type LoadInsights = AnyObj & { load_id?: string; organization_id?: string };
export type CarrierInsights = AnyObj & { carrier_id?: string; organization_id?: string };
export type ShipperInsights = AnyObj & { shipper_id?: string; organization_id?: string };
export type LaneInsights = AnyObj & { lane_key?: string; organization_id?: string };

const isUuid = (v: any) =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

const pickFirst = (...vals: any[]) => vals.find((v) => v !== undefined && v !== null && String(v).trim() !== '') ?? null;

export function deriveLaneKey(load: AnyObj | null | undefined) {
  if (!load) return null;

  const oCity = pickFirst(load.origin_city, load.pickup_city, load.originCity, load.pickupCity);
  const oState = pickFirst(load.origin_state, load.pickup_state, load.originState, load.pickupState);
  const dCity = pickFirst(load.destination_city, load.delivery_city, load.dest_city, load.destinationCity, load.deliveryCity);
  const dState = pickFirst(load.destination_state, load.delivery_state, load.dest_state, load.destinationState, load.deliveryState);

  const left = [oCity, oState].filter(Boolean).join(', ') || (oState ? String(oState) : '');
  const right = [dCity, dState].filter(Boolean).join(', ') || (dState ? String(dState) : '');

  const lane = `${left} -> ${right}`.trim();
  return lane && lane !== '->' ? lane : null;
}

export function deriveCarrierId(load: AnyObj | null | undefined) {
  if (!load) return null;
  const v = pickFirst(load.carrier_id, load.assigned_carrier_id, load.carrierId, load.assignedCarrierId);
  return isUuid(v) ? v : null;
}

export function deriveShipperId(load: AnyObj | null | undefined) {
  if (!load) return null;
  const v = pickFirst(load.shipper_id, load.customer_id, load.shipperId, load.customerId);
  return isUuid(v) ? v : null;
}

export function useNetworkIntelligence(load: AnyObj | null | undefined) {
  const loadId = isUuid(load?.id) ? load.id : null;
  const carrierId = useMemo(() => deriveCarrierId(load), [load]);
  const shipperId = useMemo(() => deriveShipperId(load), [load]);
  const laneKey = useMemo(() => deriveLaneKey(load), [load]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [loadInsights, setLoadInsights] = useState<LoadInsights | null>(null);
  const [carrierInsights, setCarrierInsights] = useState<CarrierInsights | null>(null);
  const [shipperInsights, setShipperInsights] = useState<ShipperInsights | null>(null);
  const [laneInsights, setLaneInsights] = useState<LaneInsights | null>(null);

  const fetchAll = useCallback(async () => {
    if (!loadId) return;
    setLoading(true);
    setError(null);
    try {
      const loadQ = supabase.from('load_insights').select('*').eq('load_id', loadId).maybeSingle();

      const carrierQ = carrierId
        ? supabase.from('carrier_insights').select('*').eq('carrier_id', carrierId).maybeSingle()
        : Promise.resolve({ data: null, error: null } as any);

      const shipperQ = shipperId
        ? supabase.from('shipper_insights').select('*').eq('shipper_id', shipperId).maybeSingle()
        : Promise.resolve({ data: null, error: null } as any);

      const laneQ = laneKey
        ? supabase.from('lane_insights').select('*').eq('lane_key', laneKey).maybeSingle()
        : Promise.resolve({ data: null, error: null } as any);

      const [lr, cr, sr, ar] = await Promise.all([loadQ, carrierQ, shipperQ, laneQ]);

      if (lr.error) throw lr.error;
      if (cr.error) throw cr.error;
      if (sr.error) throw sr.error;
      if (ar.error) throw ar.error;

      setLoadInsights(lr.data || null);
      setCarrierInsights(cr.data || null);
      setShipperInsights(sr.data || null);
      setLaneInsights(ar.data || null);
    } catch (e: any) {
      setError(e?.message || 'Failed to load intelligence.');
      setLoadInsights(null);
      setCarrierInsights(null);
      setShipperInsights(null);
      setLaneInsights(null);
    } finally {
      setLoading(false);
    }
  }, [carrierId, laneKey, loadId, shipperId]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  return {
    loading,
    error,
    refetch: fetchAll,
    loadId,
    carrierId,
    shipperId,
    laneKey,
    loadInsights,
    carrierInsights,
    shipperInsights,
    laneInsights,
  };
}
