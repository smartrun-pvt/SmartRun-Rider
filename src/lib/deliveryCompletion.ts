export const DELIVERY_PROOF_BUCKET = 'delivery-proofs';
export const MAX_DELIVERY_PROOF_BYTES = 5 * 1024 * 1024;

export const ALLOWED_PROOF_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function buildDeliveryProofStorageKey(
  partnerId: string,
  deliveryId: string,
  mimeType: string
): { storageKey: string; ext: string } | { error: string } {
  const ext = ALLOWED_PROOF_MIME_EXT[mimeType];
  if (!ext) {
    return { error: 'Delivery proof must be a JPG, PNG, or WebP image.' };
  }
  const safePartner = partnerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const safeDelivery = deliveryId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!safePartner || !safeDelivery) {
    return { error: 'Invalid partner or delivery identifier.' };
  }
  return {
    storageKey: `${safePartner}/${safeDelivery}/${globalThis.crypto.randomUUID()}.${ext}`,
    ext,
  };
}

export function isValidDeliveryProofKey(
  storageKey: string,
  partnerId: string,
  deliveryId: string
): boolean {
  const safePartner = partnerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const safeDelivery = deliveryId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!safePartner || !safeDelivery) return false;
  const prefix = `${safePartner}/${safeDelivery}/`;
  if (!storageKey.startsWith(prefix)) return false;
  if (storageKey.includes('..') || storageKey.includes('\\')) return false;
  return /\.(jpg|png|webp)$/.test(storageKey);
}

export function canCompleteDeliveryChecks(params: {
  otpInput: string;
  recipientName: string;
  hasRealProofFile: boolean;
  paymentMode: 'cash' | 'online';
  codConfirmed: boolean;
}): { allowed: true } | { allowed: false; reason: string } {
  const cleanOtp = params.otpInput.replace(/\D/g, '');
  if (!/^\d{4,8}$/.test(cleanOtp)) {
    return { allowed: false, reason: 'Enter the valid 4 to 8 digit OTP provided by the customer.' };
  }
  if (params.recipientName.trim().length < 2) {
    return { allowed: false, reason: 'Enter the recipient name who received the delivery.' };
  }
  if (!params.hasRealProofFile) {
    return { allowed: false, reason: 'Attach a real delivery proof photo before completing delivery.' };
  }
  if (params.paymentMode === 'cash' && !params.codConfirmed) {
    return { allowed: false, reason: 'Confirm cash collected (COD) before marking this order delivered.' };
  }
  return { allowed: true };
}
