import type { SanitizedPartnerProfile } from './types';

const DEFAULT_TIMEOUT_MS = 12_000;

// In-memory session token store (never persisted to localStorage or sessionStorage)
let inMemoryAccessToken: string | null = null;
let inflightRefreshPromise: Promise<SanitizedPartnerProfile | null> | null = null;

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

async function rawFetchJson<T>(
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
      'X-Requested-With': 'SmartRunRider',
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
      credentials: 'same-origin',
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

async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs?: number;
    skipAuth?: boolean;
    skipRefreshRetry?: boolean;
  } = {}
): Promise<T> {
  try {
    return await rawFetchJson<T>(path, options);
  } catch (err) {
    if (
      err instanceof ApiError &&
      err.status === 401 &&
      !options.skipAuth &&
      !options.skipRefreshRetry
    ) {
      const refreshedPartner = await riderApi.refreshSession();
      if (refreshedPartner) {
        return rawFetchJson<T>(path, options);
      }
    }
    throw err;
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

  async refreshSession(): Promise<SanitizedPartnerProfile | null> {
    if (inflightRefreshPromise) return inflightRefreshPromise;

    inflightRefreshPromise = (async () => {
      try {
        const data = await rawFetchJson<{
          success: boolean;
          session: { access_token: string; expires_in: number; expires_at?: number; token_type: string };
          partner: SanitizedPartnerProfile;
        }>('/api/auth/refresh', {
          method: 'POST',
          skipAuth: true,
          timeoutMs: 8000,
        });
        if (data.session?.access_token) {
          setRiderAccessToken(data.session.access_token);
          return data.partner;
        }
        return null;
      } catch {
        setRiderAccessToken(null);
        return null;
      } finally {
        inflightRefreshPromise = null;
      }
    })();

    return inflightRefreshPromise;
  },

  async getKycUploadUrl(payload: {
    docType: 'aadhaar' | 'pan' | 'driving_license' | 'vehicle_rc' | 'vehicle_insurance' | 'profile_photo';
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
    fileSizeBytes: number;
    idToken?: string;
  }) {
    return apiRequest<{
      success: boolean;
      bucket: string;
      storageKey: string;
      uploadUrl: string;
      token: string;
    }>('/api/partner/documents/upload-url', {
      method: 'POST',
      body: payload,
      skipAuth: !inMemoryAccessToken,
    });
  },

  registerPartner(
    payload: {
      fullName: string;
      phone: string;
      email: string;
      address?: string;
      emergencyContactName?: string;
      emergencyContactPhone?: string;
      hubZone?: 'kolkata_salt_lake' | 'kolkata_new_town' | 'kolkata_park_street' | 'howrah';
      dlNumber?: string;
      dlExpiry?: string;
      profilePhotoKey?: string;
      vehicleType: 'bike' | 'scooter' | 'ev' | 'three_wheeler';
      vehicleNumber: string;
      documents: {
        aadhaarFile: string;
        panFile: string;
        licenseFile: string;
        rcFile?: string;
        insuranceFile?: string;
        aadhaarKey?: string;
        panKey?: string;
        licenseKey?: string;
        rcKey?: string;
        insuranceKey?: string;
        aadhaarMime?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
        panMime?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
        licenseMime?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
        aadhaarSize?: number;
        panSize?: number;
        licenseSize?: number;
      };
      payoutMethod?: 'bank' | 'upi';
      bankAccountHolder: string;
      bankAccountNumber?: string;
      bankIfsc?: string;
      upiId?: string;
    },
    signal?: AbortSignal
  ) {
    return apiRequest<{
      success: boolean;
      applicationId: string;
      kyc_status: 'pending' | 'verified' | 'rejected';
      account_status?: 'pending' | 'approved' | 'rejected' | 'suspended';
      payoutMasked?: string;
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

  async logoutServer() {
    setRiderAccessToken(null);
    await rawFetchJson('/api/auth/logout', {
      method: 'POST',
      skipAuth: true,
      timeoutMs: 6000,
    }).catch(() => {});
  },

  getMe(signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      partner: SanitizedPartnerProfile;
      kyc_status: string;
    }>('/api/partner/me', { signal });
  },

  getDashboardSummary(signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      partner: SanitizedPartnerProfile;
      kpis: {
        todayDeliveries: number;
        pendingDeliveries: number;
        totalDeliveries: number;
        todayEarnings: number;
        weeklyEarnings: number;
        rating: number | null;
      };
      payoutAccount: {
        method: 'bank' | 'upi';
        holder: string;
        masked: string;
      } | null;
      generatedAt: string;
    }>('/api/partner/dashboard', { signal });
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
      serverTime?: string;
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

  timeoutOffer(orderId: string, signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      orderId: string;
      status: 'pending';
      reassigned: boolean;
      updatedAt: string;
    }>(`/api/orders/${encodeURIComponent(orderId)}/timeout`, {
      method: 'POST',
      signal,
    });
  },

  markArrivedPickup(orderId: string, signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      orderId: string;
      status: 'arrived_pickup';
      updatedAt: string;
    }>(`/api/orders/${encodeURIComponent(orderId)}/arrived-pickup`, {
      method: 'POST',
      signal,
    });
  },

  markArrivedCustomer(orderId: string, signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      orderId: string;
      status: 'arrived_customer';
      updatedAt: string;
    }>(`/api/orders/${encodeURIComponent(orderId)}/arrived-customer`, {
      method: 'POST',
      signal,
    });
  },

  getDeliveryProofUploadUrl(
    orderId: string,
    payload: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; fileSizeBytes: number },
    signal?: AbortSignal
  ) {
    return apiRequest<{
      success: boolean;
      bucket: string;
      storageKey: string;
      uploadUrl: string;
      token: string;
      expiresIn: number;
    }>(`/api/orders/${encodeURIComponent(orderId)}/proof-url`, {
      method: 'POST',
      body: payload,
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
    options?: {
      proofUrl?: string;
      proofStorageKey?: string;
      recipientName?: string;
      codCollected?: boolean;
      codAmount?: number;
    },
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
        ...(options?.proofStorageKey ? { proofStorageKey: options.proofStorageKey } : {}),
        ...(options?.recipientName ? { recipientName: options.recipientName } : {}),
        ...(options?.codCollected !== undefined ? { codCollected: options.codCollected } : {}),
        ...(options?.codAmount !== undefined ? { codAmount: options.codAmount } : {}),
      },
      signal,
    });
  },

  getCustomerContact(orderId: string, signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      orderId: string;
      customerName: string;
      maskedPhone: string;
      callMode: 'masked_proxy' | 'unavailable';
      proxyNumber: string | null;
    }>(`/api/orders/${encodeURIComponent(orderId)}/contact`, {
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

  getOrderHistory(
    params: { status?: 'all' | 'delivered' | 'cancelled' | 'rejected'; q?: string; from?: string; to?: string },
    signal?: AbortSignal
  ) {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.q) qs.set('q', params.q);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const suffix = qs.toString();
    return apiRequest<{
      success: boolean;
      orders: Array<Record<string, unknown>>;
    }>(`/api/orders/history${suffix ? `?${suffix}` : ''}`, { signal });
  },

  getSettings(signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      settings: {
        pushAlerts: boolean;
        orderSound: boolean;
        orderVibration: boolean;
        shiftReminders: boolean;
        mapApp: 'google' | 'apple' | 'in_app';
        language: 'en' | 'hi' | 'bn';
      };
    }>('/api/partner/settings', { signal });
  },

  updateSettings(
    patch: Partial<{
      pushAlerts: boolean;
      orderSound: boolean;
      orderVibration: boolean;
      shiftReminders: boolean;
      mapApp: 'google' | 'apple' | 'in_app';
      language: 'en' | 'hi' | 'bn';
    }>,
    signal?: AbortSignal
  ) {
    return apiRequest<{
      success: boolean;
      settings: {
        pushAlerts: boolean;
        orderSound: boolean;
        orderVibration: boolean;
        shiftReminders: boolean;
        mapApp: 'google' | 'apple' | 'in_app';
        language: 'en' | 'hi' | 'bn';
      };
    }>('/api/partner/settings', {
      method: 'PUT',
      body: patch,
      signal,
    });
  },

  getNotifications(signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      notifications: Array<{
        id: string;
        title: string;
        body: string;
        category: 'alert' | 'shift' | 'payout' | 'kyc';
        unread: boolean;
        time: string;
      }>;
    }>('/api/partner/notifications', { signal });
  },

  markNotificationRead(id: string) {
    return apiRequest<{ success: boolean }>(`/api/partner/notifications/${encodeURIComponent(id)}/read`, {
      method: 'POST',
    });
  },

  markAllNotificationsRead() {
    return apiRequest<{ success: boolean }>('/api/partner/notifications/read-all', {
      method: 'POST',
    });
  },

  registerPushToken(token: string, platform: 'web' | 'android' | 'ios' = 'web') {
    return apiRequest<{ success: boolean }>('/api/partner/push-token', {
      method: 'POST',
      body: { token, platform },
    });
  },

  getSupportTickets(signal?: AbortSignal) {
    return apiRequest<{
      success: boolean;
      tickets: Array<Record<string, unknown>>;
    }>('/api/partner/support-tickets', { signal });
  },

  createSupportTicket(payload: {
    category: 'order' | 'payout' | 'account' | 'safety' | 'general';
    subject: string;
    description: string;
    deliveryId?: string;
  }) {
    return apiRequest<{
      success: boolean;
      ticket: Record<string, unknown>;
    }>('/api/partner/support-tickets', {
      method: 'POST',
      body: payload,
    });
  },

  deleteAccount(confirmation: string, reason?: string) {
    return apiRequest<{
      success: boolean;
      deactivatedAt: string;
      message: string;
    }>('/api/partner/me', {
      method: 'DELETE',
      body: { confirmation, ...(reason ? { reason } : {}) },
    });
  },
};
