/**
 * Real-time GPS location tracker & stage-gated contact helpers for SmartRUN Delivery Partners.
 * Pure helpers are isomorphic (safe in Node tests and browser bundles).
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface LocationPingPayload {
  lat: number;
  lng: number;
  accuracy: number;
  speed: number;
  deliveryId?: string | null;
  recordedAtMs: number;
}

export type GpsTrackingStatus =
  | 'idle'
  | 'tracking'
  | 'denied'
  | 'unavailable'
  | 'timeout'
  | 'error';

export const ACTIVE_DELIVERY_MIN_INTERVAL_MS = 5_000;
export const IDLE_ONLINE_MIN_INTERVAL_MS = 20_000;
export const SERVER_HARD_MIN_INTERVAL_MS = 3_500;
export const SIGNIFICANT_MOVE_METERS = 30;
export const MAX_QUEUED_LOCATION_PINGS = 25;

const CUSTOMER_CONTACT_ALLOWED_STAGES = new Set<string>([
  'picked_up',
  'navigating_customer',
  'arrived_customer',
  'verifying_otp',
  'uploading_proof',
]);

export function isValidCoordinate(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Great-circle distance in kilometers using the Haversine formula.
 */
export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return Math.round(R * c * 1000) / 1000;
}

/**
 * Estimates city driving ETA in minutes (defaults to 22 km/h urban average for Kolkata).
 */
export function estimateEtaMinutes(distanceKm: number, speedKmh = 22): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 1;
  const safeSpeed = Number.isFinite(speedKmh) && speedKmh >= 8 && speedKmh <= 65 ? speedKmh : 22;
  return Math.max(1, Math.ceil((distanceKm / safeSpeed) * 60));
}

/**
 * Adaptive throttle decision:
 * - Active delivery: ping every 5s (or after >30m movement if >=3.5s elapsed)
 * - Idle online: ping every 20s (or after >30m movement if >=3.5s elapsed)
 */
export function shouldSendLocationPing(params: {
  lastSentAtMs: number;
  lastCoords: GeoPoint | null;
  nextCoords: GeoPoint;
  nowMs: number;
  hasActiveDelivery: boolean;
}): boolean {
  if (!isValidCoordinate(params.nextCoords.lat, params.nextCoords.lng)) return false;
  if (params.lastSentAtMs <= 0 || !params.lastCoords) return true;

  const elapsed = params.nowMs - params.lastSentAtMs;
  if (elapsed < SERVER_HARD_MIN_INTERVAL_MS) return false;

  const targetInterval = params.hasActiveDelivery
    ? ACTIVE_DELIVERY_MIN_INTERVAL_MS
    : IDLE_ONLINE_MIN_INTERVAL_MS;
  if (elapsed >= targetInterval) return true;

  const movedMeters = haversineDistanceKm(params.lastCoords, params.nextCoords) * 1000;
  return movedMeters >= SIGNIFICANT_MOVE_METERS;
}

/**
 * Bounded FIFO retry queue for transient network drops (drops oldest ping when full).
 */
export function enqueueLocationPing(
  queue: LocationPingPayload[],
  ping: LocationPingPayload,
  maxSize = MAX_QUEUED_LOCATION_PINGS
): LocationPingPayload[] {
  const next = [...queue, ping];
  if (next.length <= maxSize) return next;
  return next.slice(next.length - maxSize);
}

/**
 * Masks a phone number for privacy-safe rider UI display (keeps only country code & last 4 digits).
 */
export function maskPhoneForDisplay(rawPhone: string | null | undefined): string {
  const digits = (rawPhone ?? '').replace(/\D/g, '');
  if (digits.length < 4) return '••••••';
  const last4 = digits.slice(-4);
  if (digits.length > 10 && digits.startsWith('91')) {
    return `+91 ••••••${last4}`;
  }
  return `••••••${last4}`;
}

/**
 * Strictly allows customer contact only while the partner is actively en route or at handover.
 */
export function canContactCustomerAtStage(stage: string): boolean {
  return CUSTOMER_CONTACT_ALLOWED_STAGES.has(stage);
}

export interface BrowserLocationTrackerOptions {
  hasActiveDelivery: boolean;
  deliveryId?: string | null;
  onCoords: (coords: GeoPoint, accuracy: number, speed: number) => void;
  onStatusChange: (status: GpsTrackingStatus, message: string | null) => void;
  sendPing: (payload: LocationPingPayload) => Promise<void>;
}

/**
 * Browser Geolocation watchPosition wrapper with adaptive throttling & offline retry queue.
 */
export class BrowserLocationTracker {
  private watchId: number | null = null;
  private lastSentAtMs = 0;
  private lastCoords: GeoPoint | null = null;
  private retryQueue: LocationPingPayload[] = [];
  private isFlushing = false;
  private hasActiveDelivery: boolean;
  private deliveryId: string | null;
  private readonly onCoords: BrowserLocationTrackerOptions['onCoords'];
  private readonly onStatusChange: BrowserLocationTrackerOptions['onStatusChange'];
  private readonly sendPing: BrowserLocationTrackerOptions['sendPing'];

  private readonly handleOnline = () => {
    void this.flushQueue();
  };

  constructor(options: BrowserLocationTrackerOptions) {
    this.hasActiveDelivery = options.hasActiveDelivery;
    this.deliveryId = options.deliveryId ?? null;
    this.onCoords = options.onCoords;
    this.onStatusChange = options.onStatusChange;
    this.sendPing = options.sendPing;
  }

  public updateContext(hasActiveDelivery: boolean, deliveryId: string | null): void {
    this.hasActiveDelivery = hasActiveDelivery;
    this.deliveryId = deliveryId;
  }

  public start(): void {
    if (this.watchId !== null) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      this.onStatusChange(
        'unavailable',
        'Location services are unavailable on this device. Navigation links still work.'
      );
      return;
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
    }

    this.onStatusChange('tracking', null);
    this.watchId = navigator.geolocation.watchPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        if (!isValidCoordinate(lat, lng)) return;

        const accuracy = Number.isFinite(position.coords.accuracy) && position.coords.accuracy >= 0
          ? position.coords.accuracy
          : 0;
        const rawSpeed = position.coords.speed;
        const speed = typeof rawSpeed === 'number' && Number.isFinite(rawSpeed) && rawSpeed >= 0
          ? rawSpeed
          : 0;

        const nextCoords: GeoPoint = { lat, lng };
        this.onCoords(nextCoords, accuracy, speed);
        this.onStatusChange('tracking', null);

        const nowMs = Date.now();
        if (
          !shouldSendLocationPing({
            lastSentAtMs: this.lastSentAtMs,
            lastCoords: this.lastCoords,
            nextCoords,
            nowMs,
            hasActiveDelivery: this.hasActiveDelivery,
          })
        ) {
          return;
        }

        const ping: LocationPingPayload = {
          lat,
          lng,
          accuracy,
          speed,
          deliveryId: this.deliveryId,
          recordedAtMs: nowMs,
        };
        this.lastSentAtMs = nowMs;
        this.lastCoords = nextCoords;
        void this.dispatchPing(ping);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          this.onStatusChange(
            'denied',
            'GPS permission denied. Enable location access to share live ETA — external Maps navigation still works.'
          );
          return;
        }
        if (err.code === err.POSITION_UNAVAILABLE) {
          this.onStatusChange(
            'unavailable',
            'GPS signal unavailable. Retrying automatically when signal returns.'
          );
          return;
        }
        if (err.code === err.TIMEOUT) {
          this.onStatusChange(
            'timeout',
            'GPS fix timed out. Moving outdoors improves accuracy.'
          );
          return;
        }
        this.onStatusChange('error', 'Could not read device location.');
      },
      {
        enableHighAccuracy: true,
        maximumAge: 4_000,
        timeout: 12_000,
      }
    );
  }

  private async dispatchPing(ping: LocationPingPayload): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.retryQueue = enqueueLocationPing(this.retryQueue, ping);
      return;
    }

    try {
      await this.sendPing(ping);
      if (this.retryQueue.length > 0) {
        void this.flushQueue();
      }
    } catch {
      this.retryQueue = enqueueLocationPing(this.retryQueue, ping);
    }
  }

  private async flushQueue(): Promise<void> {
    if (this.isFlushing || this.retryQueue.length === 0) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    this.isFlushing = true;
    try {
      // Send only the most recent queued coordinate to avoid hitting rate limits with stale points
      const latest = this.retryQueue[this.retryQueue.length - 1];
      this.retryQueue = [];
      await this.sendPing(latest);
      this.lastSentAtMs = Date.now();
      this.lastCoords = { lat: latest.lat, lng: latest.lng };
    } catch {
      // Retain dropped point silently until next GPS tick or reconnect
    } finally {
      this.isFlushing = false;
    }
  }

  public stop(): void {
    if (this.watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
    }
    this.retryQueue = [];
  }
}
