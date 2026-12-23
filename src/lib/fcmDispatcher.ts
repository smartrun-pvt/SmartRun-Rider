import { getMessaging, type MulticastMessage } from 'firebase-admin/messaging';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getFirebaseAdminApp } from './firebaseAdmin';
import { logger } from './logger';

export type PushEventType =
  | 'order_offered'
  | 'order_reassigned'
  | 'order_cancelled'
  | 'kyc_updated'
  | 'partner_status'
  | 'announcement'
  | 'incentive'
  | 'support_update';

export interface PushDispatchJob {
  partnerId: string;
  eventType: PushEventType;
  title: string;
  body: string;
  data?: Record<string, string | number | boolean | null | undefined>;
  priority?: 'high' | 'normal';
}

const STALE_FCM_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
]);

function isMissingPushTableError(err: { code?: string | null } | null | undefined): boolean {
  return err?.code === '42P01' || err?.code === 'PGRST205';
}

/**
 * Normalizes FCM data payload strictly to string key-value pairs (required by FCM HTTP v1).
 * Bounds total keys and values so payloads always fit inside the 4 KB FCM limit.
 */
export function normalizeFcmDataPayload(
  raw?: Record<string, string | number | boolean | null | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  const entries = Object.entries(raw).slice(0, 20);
  for (const [k, v] of entries) {
    if (v === null || v === undefined) continue;
    const safeKey = k.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 48);
    if (!safeKey) continue;
    out[safeKey] = String(v).slice(0, 256);
  }
  return out;
}

/**
 * Returns true if an FCM error code indicates the stored device token is permanently invalid
 * and should be pruned from partner_push_tokens.
 */
export function isStaleFcmTokenError(code: string | null | undefined): boolean {
  if (!code) return false;
  return STALE_FCM_ERROR_CODES.has(code);
}

/**
 * Builds an FCM HTTP v1 multicast payload configured for urgent Android delivery alerts.
 */
export function buildFcmMulticastMessage(
  tokens: string[],
  job: PushDispatchJob
): MulticastMessage {
  const priority = job.priority ?? (job.eventType === 'order_offered' ? 'high' : 'normal');
  const dataPayload = normalizeFcmDataPayload({
    ...job.data,
    eventType: job.eventType,
    title: job.title,
    body: job.body,
  });

  const channelId =
    job.eventType === 'order_offered' || job.eventType === 'order_reassigned'
      ? 'smartrun_orders_high'
      : 'smartrun_updates';

  return {
    tokens,
    notification: {
      title: job.title.slice(0, 100),
      body: job.body.slice(0, 240),
    },
    data: dataPayload,
    android: {
      priority: priority === 'high' ? 'high' : 'normal',
      ttl: job.eventType === 'order_offered' ? 45_000 : 3_600_000,
      notification: {
        channelId,
        sound: priority === 'high' ? 'default' : undefined,
        clickAction: 'in.smartrun.rider.OPEN_ALERT',
      },
    },
  };
}

/**
 * Computes exponential backoff timestamp for failed push retries (capped at 15 minutes).
 */
export function computePushRetryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(15 * 60_000, 10_000 * Math.pow(2, safeAttempt - 1));
}

/**
 * Enqueues a push job into push_dispatch_outbox and attempts immediate best-effort FCM HTTP v1 send.
 * Never throws: push dispatch failures must not abort core order, KYC, or admin transactions.
 */
export async function dispatchPartnerPushBestEffort(
  supabaseAdmin: SupabaseClient,
  job: PushDispatchJob
): Promise<{ status: 'sent' | 'queued' | 'skipped_no_token' | 'disabled' | 'failed'; sentCount: number }> {
  const dataPayload = normalizeFcmDataPayload({ ...job.data, eventType: job.eventType });
  const priority = job.priority ?? (job.eventType === 'order_offered' ? 'high' : 'normal');
  let outboxId: string | null = null;

  try {
    const { data: inserted, error: insertErr } = await supabaseAdmin
      .from('push_dispatch_outbox')
      .insert({
        partner_id: job.partnerId,
        event_type: job.eventType,
        title: job.title.slice(0, 120),
        body: job.body.slice(0, 400),
        data_payload: dataPayload,
        priority,
        status: 'pending',
        attempts: 0,
      })
      .select('id')
      .maybeSingle();

    if (!insertErr && typeof inserted?.id === 'string') {
      outboxId = inserted.id;
    } else if (insertErr && !isMissingPushTableError(insertErr)) {
      logger.warn('Failed enqueueing push_dispatch_outbox row', {
        partnerId: job.partnerId,
        eventType: job.eventType,
        code: insertErr.code,
      });
    }
  } catch {
    // Continue to best-effort direct send
  }

  try {
    // Check partner push preferences (respect push_alerts toggle except critical account status changes)
    if (job.eventType !== 'partner_status') {
      const { data: prefs } = await supabaseAdmin
        .from('partner_settings')
        .select('push_alerts')
        .eq('partner_id', job.partnerId)
        .maybeSingle();
      if (prefs && prefs.push_alerts === false) {
        if (outboxId) {
          await supabaseAdmin
            .from('push_dispatch_outbox')
            .update({ status: 'skipped_no_token', last_error: 'push_alerts_disabled' })
            .eq('id', outboxId);
        }
        return { status: 'disabled', sentCount: 0 };
      }
    }

    const { data: tokenRows, error: tokenErr } = await supabaseAdmin
      .from('partner_push_tokens')
      .select('token')
      .eq('partner_id', job.partnerId)
      .limit(20);

    if (tokenErr) {
      if (!isMissingPushTableError(tokenErr)) {
        logger.warn('Failed loading partner push tokens', { partnerId: job.partnerId, code: tokenErr.code });
      }
      return { status: 'queued', sentCount: 0 };
    }

    const tokens = (tokenRows ?? [])
      .map((r) => String((r as { token?: string }).token ?? '').trim())
      .filter((t) => t.length >= 20);

    if (tokens.length === 0) {
      if (outboxId) {
        await supabaseAdmin
          .from('push_dispatch_outbox')
          .update({ status: 'skipped_no_token', last_error: 'no_registered_tokens' })
          .eq('id', outboxId);
      }
      return { status: 'skipped_no_token', sentCount: 0 };
    }

    const { app, hasServiceAccount } = getFirebaseAdminApp();
    if (!hasServiceAccount) {
      // Keep row queued until FIREBASE_SERVICE_ACCOUNT is configured on Cloud Run
      logger.info('FCM send deferred: FIREBASE_SERVICE_ACCOUNT not configured', {
        partnerId: job.partnerId,
        eventType: job.eventType,
        tokenCount: tokens.length,
      });
      return { status: 'queued', sentCount: 0 };
    }

    const message = buildFcmMulticastMessage(tokens, job);
    const response = await getMessaging(app).sendEachForMulticast(message);

    // Prune permanently stale tokens
    const staleTokens: string[] = [];
    response.responses.forEach((resp, idx) => {
      if (!resp.success && isStaleFcmTokenError(resp.error?.code)) {
        staleTokens.push(tokens[idx]);
      }
    });
    if (staleTokens.length > 0) {
      await supabaseAdmin
        .from('partner_push_tokens')
        .delete()
        .eq('partner_id', job.partnerId)
        .in('token', staleTokens);
    }

    if (response.successCount > 0) {
      if (outboxId) {
        await supabaseAdmin
          .from('push_dispatch_outbox')
          .update({
            status: 'sent',
            attempts: 1,
            sent_at: new Date().toISOString(),
            last_error: null,
          })
          .eq('id', outboxId);
      }
      return { status: 'sent', sentCount: response.successCount };
    }

    const firstErr = response.responses.find((r) => !r.success)?.error?.code ?? 'fcm_send_failed';
    if (outboxId) {
      const nextRetry = new Date(Date.now() + computePushRetryDelayMs(1)).toISOString();
      await supabaseAdmin
        .from('push_dispatch_outbox')
        .update({
          status: staleTokens.length === tokens.length ? 'skipped_no_token' : 'pending',
          attempts: 1,
          next_retry_at: nextRetry,
          last_error: firstErr.slice(0, 200),
        })
        .eq('id', outboxId);
    }
    return { status: 'failed', sentCount: 0 };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'fcm_exception';
    logger.warn('FCM push dispatch exception (retained in outbox)', {
      partnerId: job.partnerId,
      eventType: job.eventType,
      error: errMsg,
    });
    if (outboxId) {
      await supabaseAdmin
        .from('push_dispatch_outbox')
        .update({
          attempts: 1,
          next_retry_at: new Date(Date.now() + computePushRetryDelayMs(1)).toISOString(),
          last_error: errMsg.slice(0, 200),
        })
        .eq('id', outboxId);
    }
    return { status: 'failed', sentCount: 0 };
  }
}
