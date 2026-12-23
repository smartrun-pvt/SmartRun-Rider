import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { getSupabaseAdmin } from './supabase';
import { requireRider } from './authMiddleware';
import { logger } from './logger';
import { formatZodError } from './schemas';
import { getServerEnv } from './env';
import { buildClearRefreshCookieHeader } from './partnerSecurity';
import { revokeAllPartnerRefreshSessions } from './mobileAuth';
import { canDeletePartnerAccount, formatRelativeNotificationTime, toIstWallDate } from './stage9Helpers';

function isSecureCookieRequest(req: Request): boolean {
  const env = getServerEnv();
  if (env.isProduction) return true;
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) || req.protocol;
  return proto.split(',')[0].trim().toLowerCase() === 'https';
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const historyQuerySchema = z.object({
  status: z.enum(['all', 'delivered', 'cancelled', 'rejected']).default('all'),
  q: z.string().trim().max(100).optional(),
  from: z.string().trim().regex(ISO_DATE_RE).optional(),
  to: z.string().trim().regex(ISO_DATE_RE).optional(),
});

const settingsBodySchema = z.object({
  pushAlerts: z.boolean().optional(),
  orderSound: z.boolean().optional(),
  orderVibration: z.boolean().optional(),
  shiftReminders: z.boolean().optional(),
  mapApp: z.enum(['google', 'apple', 'in_app']).optional(),
  language: z.enum(['en', 'hi', 'bn']).optional(),
});

const notificationIdParamSchema = z.object({
  id: z.string().trim().uuid('Invalid notification id'),
});

const pushTokenBodySchema = z.object({
  token: z.string().trim().min(20).max(1024),
  platform: z.enum(['web', 'android', 'ios']).default('web'),
});

const supportTicketBodySchema = z.object({
  category: z.enum(['order', 'payout', 'account', 'safety', 'general']).default('general'),
  deliveryId: z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  subject: z.string().trim().min(3, 'Enter a short subject').max(120),
  description: z.string().trim().min(8, 'Describe the issue in at least 8 characters').max(1500),
});

const deleteAccountBodySchema = z.object({
  confirmation: z.string().trim().min(1).max(32),
  reason: z.string().trim().max(240).optional(),
});

function isMissingTableOrCol(err: { code?: string | null } | null | undefined): boolean {
  return err?.code === '42P01' || err?.code === 'PGRST205' || err?.code === '42703' || err?.code === 'PGRST204';
}

function stripSensitiveFields(record: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...record };
  delete copy.delivery_otp;
  delete copy.deliveryOtp;
  delete copy.customer_otp;
  delete copy.otp;
  delete copy.otp_hash;
  delete copy.customer_phone;
  return copy;
}

const DEFAULT_SETTINGS = {
  pushAlerts: true,
  orderSound: true,
  orderVibration: true,
  shiftReminders: true,
  mapApp: 'google' as const,
  language: 'en' as const,
};

export function createPartnerLifecycleRouter(): Router {
  const router = Router();

  // GET /api/orders/history?status=&q=&from=&to=
  router.get('/orders/history', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = historyQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid history filter parameters',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const riderId = req.rider!.id;
      const { status, q, from, to } = parsed.data;
      const supabaseAdmin = getSupabaseAdmin();

      let query = supabaseAdmin
        .from('deliveries')
        .select('*')
        .eq('delivery_partner_id', riderId)
        .order('updated_at', { ascending: false })
        .limit(100);

      if (status !== 'all') {
        query = query.eq('status', status);
      } else {
        query = query.in('status', ['delivered', 'cancelled', 'rejected']);
      }

      const { data, error } = await query;
      if (error) {
        if (isMissingTableOrCol(error)) {
          res.status(200).json({ success: true, orders: [], migrationPending: true });
          return;
        }
        logger.error('Failed loading order history', { partnerId: riderId, code: error.code });
        res.status(502).json({ success: false, error: 'Could not load delivery history' });
        return;
      }

      const needle = (q ?? '').toLowerCase();
      const filtered = (Array.isArray(data) ? data : [])
        .map((r) => stripSensitiveFields(r as Record<string, unknown>))
        .filter((row) => {
          const ts = String(row.delivered_at ?? row.updated_at ?? row.created_at ?? '');
          const ist = ts ? toIstWallDate(ts) : null;
          const istDate = ist
            ? `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`
            : '';
          if (from && istDate && istDate < from) return false;
          if (to && istDate && istDate > to) return false;
          if (needle) {
            const hay = `${row.order_number ?? row.order_id ?? row.id ?? ''} ${row.store_name ?? ''} ${row.customer_name ?? ''} ${row.customer_address ?? row.drop_address ?? ''}`.toLowerCase();
            if (!hay.includes(needle)) return false;
          }
          return true;
        });

      res.status(200).json({
        success: true,
        orders: filtered,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/partner/settings
  router.get('/partner/settings', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const riderId = req.rider!.id;
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin
        .from('partner_settings')
        .select('*')
        .eq('partner_id', riderId)
        .maybeSingle();

      if (error) {
        if (isMissingTableOrCol(error)) {
          res.status(200).json({ success: true, settings: DEFAULT_SETTINGS, migrationPending: true });
          return;
        }
        res.status(502).json({ success: false, error: 'Failed to load partner settings' });
        return;
      }

      if (!data) {
        res.status(200).json({ success: true, settings: DEFAULT_SETTINGS });
        return;
      }

      const row = data as Record<string, unknown>;
      res.status(200).json({
        success: true,
        settings: {
          pushAlerts: Boolean(row.push_alerts ?? true),
          orderSound: Boolean(row.order_sound ?? true),
          orderVibration: Boolean(row.order_vibration ?? true),
          shiftReminders: Boolean(row.shift_reminders ?? true),
          mapApp: (row.map_app as 'google' | 'apple' | 'in_app') || 'google',
          language: (row.language as 'en' | 'hi' | 'bn') || 'en',
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // PUT /api/partner/settings
  router.put('/partner/settings', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = settingsBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid settings payload',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const riderId = req.rider!.id;
      const patch = parsed.data;
      const dbPatch: Record<string, unknown> = {
        partner_id: riderId,
        updated_at: new Date().toISOString(),
      };
      if (patch.pushAlerts !== undefined) dbPatch.push_alerts = patch.pushAlerts;
      if (patch.orderSound !== undefined) dbPatch.order_sound = patch.orderSound;
      if (patch.orderVibration !== undefined) dbPatch.order_vibration = patch.orderVibration;
      if (patch.shiftReminders !== undefined) dbPatch.shift_reminders = patch.shiftReminders;
      if (patch.mapApp !== undefined) dbPatch.map_app = patch.mapApp;
      if (patch.language !== undefined) dbPatch.language = patch.language;

      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin
        .from('partner_settings')
        .upsert(dbPatch, { onConflict: 'partner_id' })
        .select('*')
        .single();

      if (error) {
        if (isMissingTableOrCol(error)) {
          res.status(503).json({
            success: false,
            error: 'Settings storage migration is pending. Preferences updated locally for now.',
          });
          return;
        }
        logger.error('Failed persisting partner_settings', { partnerId: riderId, code: error.code });
        res.status(502).json({ success: false, error: 'Failed to save partner settings' });
        return;
      }

      const row = data as Record<string, unknown>;
      res.status(200).json({
        success: true,
        settings: {
          pushAlerts: Boolean(row.push_alerts ?? true),
          orderSound: Boolean(row.order_sound ?? true),
          orderVibration: Boolean(row.order_vibration ?? true),
          shiftReminders: Boolean(row.shift_reminders ?? true),
          mapApp: (row.map_app as 'google' | 'apple' | 'in_app') || 'google',
          language: (row.language as 'en' | 'hi' | 'bn') || 'en',
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/partner/notifications
  router.get('/partner/notifications', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const riderId = req.rider!.id;
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin
        .from('partner_notifications')
        .select('id,title,body,category,unread,created_at')
        .eq('partner_id', riderId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) {
        if (isMissingTableOrCol(error)) {
          res.status(200).json({ success: true, notifications: [], migrationPending: true });
          return;
        }
        res.status(502).json({ success: false, error: 'Failed to load notifications' });
        return;
      }

      const notifications = (Array.isArray(data) ? data : []).map((row) => {
        const r = row as {
          id: string;
          title: string;
          body: string;
          category: 'alert' | 'shift' | 'payout' | 'kyc';
          unread: boolean;
          created_at: string;
        };
        return {
          id: r.id,
          title: r.title,
          body: r.body,
          category: r.category,
          unread: Boolean(r.unread),
          time: formatRelativeNotificationTime(r.created_at),
          createdAt: r.created_at,
        };
      });

      res.status(200).json({ success: true, notifications });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/partner/notifications/read-all
  router.post('/partner/notifications/read-all', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const riderId = req.rider!.id;
      const supabaseAdmin = getSupabaseAdmin();
      const { error } = await supabaseAdmin
        .from('partner_notifications')
        .update({ unread: false })
        .eq('partner_id', riderId)
        .eq('unread', true);

      if (error && !isMissingTableOrCol(error)) {
        res.status(502).json({ success: false, error: 'Could not mark notifications read' });
        return;
      }
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/partner/notifications/:id/read
  router.post('/partner/notifications/:id/read', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = notificationIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({ success: false, error: 'Invalid notification id' });
        return;
      }
      const riderId = req.rider!.id;
      const supabaseAdmin = getSupabaseAdmin();
      const { error } = await supabaseAdmin
        .from('partner_notifications')
        .update({ unread: false })
        .eq('id', paramParsed.data.id)
        .eq('partner_id', riderId);

      if (error && !isMissingTableOrCol(error)) {
        res.status(502).json({ success: false, error: 'Could not update notification' });
        return;
      }
      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/partner/push-token
  router.post('/partner/push-token', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = pushTokenBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid push token payload',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const riderId = req.rider!.id;
      const supabaseAdmin = getSupabaseAdmin();
      const { error } = await supabaseAdmin
        .from('partner_push_tokens')
        .upsert(
          {
            partner_id: riderId,
            token: parsed.data.token,
            platform: parsed.data.platform,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'token' }
        );

      if (error) {
        if (isMissingTableOrCol(error)) {
          res.status(503).json({ success: false, error: 'Push token registry migration is pending.' });
          return;
        }
        res.status(502).json({ success: false, error: 'Failed to register push token' });
        return;
      }

      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/partner/push-token (unlinks device token for authenticated partner on logout)
  router.delete('/partner/push-token', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tokenRaw = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      if (tokenRaw.length < 20 || tokenRaw.length > 1024) {
        res.status(400).json({
          success: false,
          error: 'Valid device push token is required to unlink.',
        });
        return;
      }

      const riderId = req.rider!.id;
      const supabaseAdmin = getSupabaseAdmin();
      const { error } = await supabaseAdmin
        .from('partner_push_tokens')
        .delete()
        .eq('partner_id', riderId)
        .eq('token', tokenRaw);

      if (error && !isMissingTableOrCol(error)) {
        res.status(502).json({ success: false, error: 'Failed to unlink push token' });
        return;
      }

      res.status(200).json({ success: true });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/partner/support-tickets
  router.get('/partner/support-tickets', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const riderId = req.rider!.id;
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin
        .from('partner_support_tickets')
        .select('id,delivery_id,category,subject,description,status,created_at,updated_at')
        .eq('partner_id', riderId)
        .order('created_at', { ascending: false })
        .limit(30);

      if (error) {
        if (isMissingTableOrCol(error)) {
          res.status(200).json({ success: true, tickets: [], migrationPending: true });
          return;
        }
        res.status(502).json({ success: false, error: 'Failed to load support tickets' });
        return;
      }

      res.status(200).json({ success: true, tickets: Array.isArray(data) ? data : [] });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/partner/support-tickets
  router.post('/partner/support-tickets', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = supportTicketBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Please fill out subject and issue details.',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const riderId = req.rider!.id;
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin
        .from('partner_support_tickets')
        .insert({
          partner_id: riderId,
          delivery_id: parsed.data.deliveryId ?? null,
          category: parsed.data.category,
          subject: parsed.data.subject,
          description: parsed.data.description,
          status: 'open',
        })
        .select('id,delivery_id,category,subject,description,status,created_at,updated_at')
        .single();

      if (error) {
        if (isMissingTableOrCol(error)) {
          res.status(503).json({ success: false, error: 'Support ticket storage migration is pending.' });
          return;
        }
        logger.error('Failed creating support ticket', { partnerId: riderId, code: error.code });
        res.status(502).json({ success: false, error: 'Could not submit support ticket' });
        return;
      }

      res.status(201).json({ success: true, ticket: data });
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/partner/me (real account deactivation + audit trail + cookie revocation)
  router.delete('/partner/me', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = deleteAccountBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Type DELETE to confirm account deletion.',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const rider = req.rider!;
      const supabaseAdmin = getSupabaseAdmin();

      // Prevent deleting account while carrying an active delivery
      const { count: activeCount, error: countErr } = await supabaseAdmin
        .from('deliveries')
        .select('id', { count: 'exact', head: true })
        .eq('delivery_partner_id', rider.id)
        .in('status', ['assigned', 'arrived_pickup', 'picked_up', 'in_transit', 'out_for_delivery', 'arrived_customer']);

      if (countErr && !isMissingTableOrCol(countErr)) {
        res.status(502).json({ success: false, error: 'Could not verify active deliveries before deletion.' });
        return;
      }

      const guard = canDeletePartnerAccount({
        activeDeliveryCount: activeCount ?? 0,
        confirmation: parsed.data.confirmation,
      });
      if (!guard.allowed) {
        res.status(guard.statusCode).json({
          success: false,
          code: guard.statusCode === 409 ? 'ACTIVE_DELIVERY_EXISTS' : 'INVALID_CONFIRMATION',
          error: guard.reason,
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const reason = parsed.data.reason || 'Partner requested account deletion';

      // Soft-deactivate partner (retains financial/tax payout records cleanly)
      let updateRes = await supabaseAdmin
        .from('delivery_partners')
        .update({
          is_active: false,
          is_online: false,
          account_status: 'suspended',
          suspended_reason: 'Account deleted by partner',
          deleted_at: nowIso,
          deletion_reason: reason,
          updated_at: nowIso,
        })
        .eq('id', rider.id);

      if (updateRes.error && isMissingTableOrCol(updateRes.error)) {
        updateRes = await supabaseAdmin
          .from('delivery_partners')
          .update({
            is_active: false,
            is_online: false,
            updated_at: nowIso,
          })
          .eq('id', rider.id);
      }

      if (updateRes.error) {
        logger.error('Failed deactivating partner account', { partnerId: rider.id, code: updateRes.error.code });
        res.status(502).json({ success: false, error: 'Could not deactivate account right now.' });
        return;
      }

      // Remove push tokens, revoke native refresh sessions, and write audit log best-effort
      await Promise.all([
        supabaseAdmin.from('partner_push_tokens').delete().eq('partner_id', rider.id),
        revokeAllPartnerRefreshSessions({
          supabaseAdmin,
          partnerId: rider.id,
          reason: 'partner_self_delete',
        }),
      ]);
      await supabaseAdmin.from('partner_audit_logs').insert({
        actor_id: rider.id,
        actor_role: 'partner',
        target_partner_id: rider.id,
        action: 'partner_self_delete',
        metadata: { reason },
      });

      res.setHeader('Set-Cookie', buildClearRefreshCookieHeader(isSecureCookieRequest(req)));
      res.status(200).json({
        success: true,
        deactivatedAt: nowIso,
        message: 'Your partner account has been deactivated and signed out.',
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
