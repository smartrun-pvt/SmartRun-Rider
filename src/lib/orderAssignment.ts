export type AssignmentErrorCode =
  | 'ALREADY_ASSIGNED'
  | 'OFFER_EXPIRED'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_STATE';

export interface ClassifiedAssignmentError {
  statusCode: 400 | 403 | 404 | 409;
  code: AssignmentErrorCode;
  message: string;
}

export function classifyAssignmentRpcError(
  error: { code?: string | null; message?: string | null },
  action: 'accept' | 'reject' | 'pickup' | 'deliver'
): ClassifiedAssignmentError {
  const code = (error.code || '').toUpperCase();
  const msg = (error.message || '').trim();
  const lower = msg.toLowerCase();

  if (lower.includes('expired')) {
    return {
      statusCode: 409,
      code: 'OFFER_EXPIRED',
      message: 'This delivery offer has expired and is being reassigned.',
    };
  }

  if (
    code === '40001' ||
    code === '23505' ||
    lower.includes('already assigned') ||
    lower.includes('already accepted') ||
    lower.includes('already taken') ||
    lower.includes('no longer available') ||
    lower.includes('no longer open') ||
    lower.includes('conflict')
  ) {
    return {
      statusCode: 409,
      code: 'ALREADY_ASSIGNED',
      message: 'This order was already accepted by another partner or is no longer available.',
    };
  }

  if (code === 'P0002' || lower.includes('not found') || lower.includes('unavailable')) {
    return {
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Delivery not found or no longer active.',
    };
  }

  if (code === '42501' || lower.includes('forbidden') || lower.includes('unauthorized')) {
    return {
      statusCode: 403,
      code: 'FORBIDDEN',
      message: msg || 'You are not authorized to update this delivery.',
    };
  }

  return {
    statusCode: 400,
    code: 'INVALID_STATE',
    message: msg || `Unable to ${action} this delivery right now.`,
  };
}

export function resolveOfferRemainingSeconds(
  offerExpiresAt: string | null | undefined,
  nowMs: number = Date.now(),
  fallbackSeconds = 45
): number {
  if (!offerExpiresAt) return Math.max(0, Math.floor(fallbackSeconds));
  const targetMs = new Date(offerExpiresAt).getTime();
  if (!Number.isFinite(targetMs)) return Math.max(0, Math.floor(fallbackSeconds));
  return Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
}

export function buildActionFailureMessage(
  status: number | null,
  serverMessage: string | null | undefined,
  fallback: string
): string {
  if (status === 409) {
    return (
      serverMessage ||
      'This order was already accepted by another partner or its offer expired.'
    );
  }
  if (status === 403) {
    return serverMessage || 'Your account must be approved and online to perform this action.';
  }
  if (status === 401) {
    return 'Your session expired. Please sign in again.';
  }
  return serverMessage || fallback;
}

export function applyShiftRollback(
  previousBooked: string[],
  slotId: string
): string[] {
  return previousBooked.includes(slotId)
    ? [...previousBooked]
    : [...previousBooked];
}

export interface ConcurrentAcceptOutcome {
  partnerId: string;
  statusCode: 200 | 409;
  winnerId: string | null;
}

/**
 * Deterministic model of the PostgreSQL FOR UPDATE row-lock accept semantics.
 * Used by unit tests to prove concurrent accepts resolve strictly to one 200 and N-1 409s.
 */
export async function simulateConcurrentAcceptRace(
  delivery: {
    id: string;
    status: string;
    assignedPartnerId: string | null;
    offerExpiresAt: string | null;
  },
  partnerIds: string[],
  nowMs: number = Date.now()
): Promise<ConcurrentAcceptOutcome[]> {
  let locked = false;
  const waiters: Array<() => void> = [];

  const acquire = async () => {
    while (locked) {
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
    locked = true;
  };
  const release = () => {
    locked = false;
    const next = waiters.shift();
    if (next) next();
  };

  return Promise.all(
    partnerIds.map(async (partnerId) => {
      await acquire();
      try {
        await Promise.resolve();
        const expired =
          delivery.offerExpiresAt !== null &&
          new Date(delivery.offerExpiresAt).getTime() <= nowMs;
        if (
          expired ||
          delivery.assignedPartnerId !== null ||
          !['pending', 'offered', 'ready_for_pickup'].includes(delivery.status)
        ) {
          return { partnerId, statusCode: 409 as const, winnerId: delivery.assignedPartnerId };
        }
        delivery.assignedPartnerId = partnerId;
        delivery.status = 'assigned';
        return { partnerId, statusCode: 200 as const, winnerId: partnerId };
      } finally {
        release();
      }
    })
  );
}
