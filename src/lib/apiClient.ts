import type { SanitizedPartnerProfile } from './types';

const DEFAULT_TIMEOUT_MS = 12_000;

// In-memory session token store (never persisted to localStorage or sessionStorage)
let inMemoryAccessToken: string | null = null;

export function setRiderAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getRiderAccessToken(): string | null {
  return inMemoryAccessToken;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly payload: unknown;

  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs?: number;
    skipAuth?: boolean;
  } = {}
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (!options.skipAuth && inMemoryAccessToken) {
      headers['Authorization'] = `Bearer ${inMemoryAccessToken}`;
    }

    const res = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error
          : null) || `Request failed with status ${res.status}`;
      throw new ApiError(msg, res.status, data);
    }

    return data as T;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export const riderApi = {
  async loginWithFirebaseToken(idToken: string) {
    const data = await apiRequest<{
      success: boolean;
      session: {
        access_token: string;
        refresh_token: string;
        expires_in: number;
        expires_at?: number;
        token_type: string;
      };
      user: { id: string; phone: string };
      partner: SanitizedPartnerProfile;
    }>('/api/auth/login', {
      method: 'POST',
      body: { idToken },
      skipAuth: true,
    });

    if (data.session?.access_token) {
      setRiderAccessToken(data.session.access_token);
    }
    return data;
  },

  registerPartner(
    payload: {
      fullName: string;
      phone: string;
      email: string;
      vehicleType: 'bike' | 'scooter' | 'ev' | 'three_wheeler';
      vehicleNumber: string;
      documents: {
        aadhaarFile: string;
        panFile: string;
        licenseFile: string;
      };
      bankAccountHolder: string;
      bankAccountNumber: string;
      bankIfsc: string;
    },
    signal?: AbortSignal
  ) {
    return apiRequest<{
      success: boolean;
      applicationId: string;
      kyc_status: 'pending' | 'verified' | 'rejected';
      submittedAt: string;
      message: string;
    }>('/api/auth/register', {
      method: 'POST',
      body: payload,
      skipAuth: true,
      signal,
    });
  },

  logout() {
    setRiderAccessToken(null);
  },

  getMe(signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      partner: SanitizedPartnerProfile;
      kyc_status: string;
    }>('/api/partner/me', { signal });
  },

  updateStatus(isOnline: boolean, signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      partnerId: string;
      isOnline: boolean;
      updatedAt: string;
      message: string;
    }>('/api/partner/status', {
      method: 'PUT',
      body: { isOnline },
      signal,
    });
  },

  getOrders(signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      orders: unknown[];
    }>('/api/orders', { signal });
  },

  respondToOrder(orderId: string, action: 'accept' | 'reject', signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      orderId: string;
      status: 'assigned' | 'rejected';
      updatedAt: string;
    }>(`/api/orders/${encodeURIComponent(orderId)}/accept`, {
      method: 'POST',
      body: { action },
      signal,
    });
  },

  markPickedUp(orderId: string, signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      orderId: string;
      status: 'picked_up';
      updatedAt: string;
    }>(`/api/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      body: { status: 'picked_up' },
      signal,
    });
  },

  completeDelivery(
    orderId: string,
    otp: string,
    options?: { proofUrl?: string; recipientName?: string },
    signal?: AbortSignal
  ) {
    return apiRequest<{
      success: boolean;
      orderId: string;
      status: 'delivered';
      updatedAt: string;
    }>(`/api/orders/${encodeURIComponent(orderId)}/deliver`, {
      method: 'POST',
      body: {
        otp,
        ...(options?.proofUrl ? { proofUrl: options.proofUrl } : {}),
        ...(options?.recipientName ? { recipientName: options.recipientName } : {}),
      },
      signal,
    });
  },

  sendLocation(
    payload: { lat: number; lng: number; accuracy?: number; speed?: number; deliveryId?: string | null },
    signal?: AbortSignal
  ) {
    return apiRequest<{
      success: boolean;
      lat: number;
      lng: number;
      deliveryUpdated: boolean;
      updatedAt: string;
    }>('/api/location', {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  getEarnings(range: 'daily' | 'week' | 'month' = 'daily', signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      range: 'daily' | 'week' | 'month';
      summary: {
        totalAmount: number;
        basePay: number;
        surgePay: number;
        tips: number;
        incentive: number;
        adjustments: number;
        ordersCount: number;
        dutyHours: string;
      };
      items: Array<{
        id: string;
        title: string;
        subtitle: string;
        amount: number;
        basePay: number;
        surgePay: number;
        tips: number;
        incentive: number;
        adjustments: number;
        ordersCount: number;
        dutyHours: string;
      }>;
    }>(`/api/earnings?range=${encodeURIComponent(range)}`, { signal });
  },

  getPayouts(signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      payouts: Array<{
        id: string;
        amount: number;
        status: string;
        periodStart: string | null;
        periodEnd: string | null;
        referenceId: string | null;
        paidAt: string | null;
        createdAt: string | null;
      }>;
    }>('/api/payouts', { signal });
  },

  getShifts(from?: string, to?: string, signal?: AbortSignal) {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return apiRequest<{
      success: boolean;
      from: string;
      to: string;
      shifts: unknown[];
      bookedSlotsByDate: Record<string, string[]>;
    }>(`/api/shifts${qs ? `?${qs}` : ''}`, { signal });
  },

  bookShift(dateId: string, slotId: string, action: 'book' | 'cancel', signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      dateId: string;
      bookedSlotIds: string[];
      updatedAt: string;
    }>('/api/shifts/book', {
      method: 'PUT',
      body: { dateId, slotId, action },
      signal,
    });
  },
};
