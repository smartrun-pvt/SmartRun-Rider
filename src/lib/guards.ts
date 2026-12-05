/**
 * Server-side security guards for OTP brute-force lockout and GPS location rate throttling.
 * Uses bounded in-memory maps with TTL cleanup to prevent memory leaks on long-lived Cloud Run instances.
 */

const MAX_MAP_ENTRIES = 20_000;

export const MAX_WRONG_OTP_ATTEMPTS = 5;
const OTP_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours per delivery

interface OtpRecord {
  wrongAttempts: number;
  updatedAt: number;
}

class OtpAttemptGuard {
  private readonly records = new Map<string, OtpRecord>();
  private readonly inFlight = new Set<string>();

  private key(riderId: string, deliveryId: string): string {
    return `${riderId}:${deliveryId}`;
  }

  private pruneIfNeeded(now: number): void {
    if (this.records.size < MAX_MAP_ENTRIES) return;
    for (const [k, rec] of this.records.entries()) {
      if (now - rec.updatedAt > OTP_WINDOW_MS) {
        this.records.delete(k);
      }
    }
  }

  public isLocked(riderId: string, deliveryId: string): { locked: boolean; attempts: number; remaining: number } {
    const rec = this.records.get(this.key(riderId, deliveryId));
    const attempts = rec?.wrongAttempts ?? 0;
    const locked = attempts >= MAX_WRONG_OTP_ATTEMPTS;
    return {
      locked,
      attempts,
      remaining: Math.max(0, MAX_WRONG_OTP_ATTEMPTS - attempts),
    };
  }

  /**
   * Acquires a per-delivery lock to prevent concurrent OTP race-condition brute-forcing.
   */
  public acquireInFlight(riderId: string, deliveryId: string): boolean {
    const k = this.key(riderId, deliveryId);
    if (this.inFlight.has(k)) return false;
    this.inFlight.add(k);
    return true;
  }

  public releaseInFlight(riderId: string, deliveryId: string): void {
    this.inFlight.delete(this.key(riderId, deliveryId));
  }

  public recordFailure(riderId: string, deliveryId: string): {
    attempts: number;
    remaining: number;
    locked: boolean;
  } {
    const now = Date.now();
    this.pruneIfNeeded(now);
    const k = this.key(riderId, deliveryId);
    const prev = this.records.get(k);
    const attempts = (prev?.wrongAttempts ?? 0) + 1;
    this.records.set(k, { wrongAttempts: attempts, updatedAt: now });
    return {
      attempts,
      remaining: Math.max(0, MAX_WRONG_OTP_ATTEMPTS - attempts),
      locked: attempts >= MAX_WRONG_OTP_ATTEMPTS,
    };
  }

  public clear(riderId: string, deliveryId: string): void {
    this.records.delete(this.key(riderId, deliveryId));
  }
}

export const LOCATION_MIN_INTERVAL_MS = 3_000; // Max 1 call per 3s per rider

class LocationThrottleGuard {
  private readonly lastSeenMs = new Map<string, number>();

  private pruneIfNeeded(now: number): void {
    if (this.lastSeenMs.size < MAX_MAP_ENTRIES) return;
    for (const [riderId, ts] of this.lastSeenMs.entries()) {
      if (now - ts > 60_000) {
        this.lastSeenMs.delete(riderId);
      }
    }
  }

  /**
   * Atomically checks and records a location update timestamp.
   * Returns allowed=false with retryAfterMs if called within 3 seconds of the previous accepted call.
   */
  public tryConsume(riderId: string): { allowed: boolean; retryAfterMs: number } {
    const now = Date.now();
    this.pruneIfNeeded(now);
    const prev = this.lastSeenMs.get(riderId);

    if (prev !== undefined) {
      const elapsed = now - prev;
      if (elapsed < LOCATION_MIN_INTERVAL_MS) {
        return {
          allowed: false,
          retryAfterMs: LOCATION_MIN_INTERVAL_MS - elapsed,
        };
      }
    }

    this.lastSeenMs.set(riderId, now);
    return { allowed: true, retryAfterMs: 0 };
  }
}

export const otpAttemptGuard = new OtpAttemptGuard();
export const locationThrottleGuard = new LocationThrottleGuard();
