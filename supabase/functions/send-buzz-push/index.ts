// deno-lint-ignore-file no-explicit-any
// =============================================================================
// send-buzz-push — Supabase Edge Function (Deno)
//
// Two ways to trigger it:
//   1. Database Webhook on `public.buzzes` INSERT  (payload: { type, record })
//      -> secure it with header `x-webhook-secret: $BUZZ_WEBHOOK_SECRET`.
//   2. Client invoke: supabase.functions.invoke('send-buzz-push', { body: { buzzId } })
//      -> caller's JWT is verified and must be the buzz sender.
//
// Dispatches HIGH-priority Android pushes through the Expo Push API (which relays
// to FCM). The `data` payload carries everything the device needs to vibrate and
// refresh its floating bubble even when the app is closed:
//   { type:'buzz', buzzId, groupId, groupType, fromUserId, fromName, pattern,
//     vibrationMs:number[], speechText, message }
//
// The `push_sent_at` column is claimed atomically so a buzz is never pushed twice
// even if both triggers are wired up.
//
// Required secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-provided)
// Optional:        BUZZ_WEBHOOK_SECRET, EXPO_ACCESS_TOKEN
// =============================================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

type BuzzPattern = 'short' | 'double' | 'heartbeat' | 'sos';

const VIBRATION_MS: Record<BuzzPattern, number[]> = {
  short: [0, 220, 80, 260],
  double: [0, 180, 90, 220],
  heartbeat: [0, 140, 90, 160, 420, 140, 90, 160],
  sos: [0, 200, 100, 200, 100, 200, 300, 600, 100, 600, 100, 600, 300, 200, 100, 200, 100, 200],
};

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_CHUNK = 100;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function speechFor(pattern: BuzzPattern, fromName: string, message: string | null): string {
  if (message && message.trim()) return message.trim().slice(0, 80);
  switch (pattern) {
    case 'sos':
      return `🚨 ${fromName} needs you!`;
    case 'heartbeat':
      return `💗 ${fromName} is thinking of you`;
    case 'double':
      return `${fromName} says hi 👋`;
    default:
      return `${fromName} buzzed you 🐾`;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'server_misconfigured' }, 500);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  // ---- Authenticate the caller ------------------------------------------------
  const webhookSecret = Deno.env.get('BUZZ_WEBHOOK_SECRET');
  const providedSecret = req.headers.get('x-webhook-secret');
  const isWebhook = !!webhookSecret && providedSecret === webhookSecret;
  let callerId: string | null = null;

  if (!isWebhook) {
    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '');
    if (!jwt) return json({ error: 'unauthorized' }, 401);
    const { data, error } = await admin.auth.getUser(jwt);
    if (error || !data.user) return json({ error: 'unauthorized' }, 401);
    callerId = data.user.id;
  }

  const buzzId: string | undefined = body?.buzzId ?? body?.record?.id;
  if (!buzzId) return json({ error: 'missing_buzz_id' }, 400);

  // ---- Atomically claim the buzz (dedupe webhook + client invoke) -------------
  let claimQuery = admin
    .from('buzzes')
    .update({ push_sent_at: new Date().toISOString() })
    .eq('id', buzzId)
    .is('push_sent_at', null);
  if (callerId) claimQuery = claimQuery.eq('from_user_id', callerId);
  const { data: claimed, error: claimErr } = await claimQuery.select('*').maybeSingle();
  if (claimErr) return json({ error: claimErr.message }, 500);
  if (!claimed) return json({ ok: true, skipped: 'already_sent_or_not_found' });

  const buzz = claimed as {
    id: string;
    group_id: string;
    from_user_id: string;
    to_user_ids: string[];
    pattern: BuzzPattern;
    message: string | null;
  };

  // ---- Load sender, group and recipient tokens --------------------------------
  const [{ data: sender }, { data: group }, { data: recipients }] = await Promise.all([
    admin.from('profiles').select('display_name').eq('id', buzz.from_user_id).maybeSingle(),
    admin.from('groups').select('type').eq('id', buzz.group_id).maybeSingle(),
    admin
      .from('profiles')
      .select('id, push_token')
      .in('id', buzz.to_user_ids)
      .not('push_token', 'is', null),
  ]);

  const fromName: string = sender?.display_name ?? 'Someone';
  const groupType: 'partner' | 'circle' = group?.type === 'circle' ? 'circle' : 'partner';
  const pattern: BuzzPattern = buzz.pattern in VIBRATION_MS ? buzz.pattern : 'short';
  const isSos = pattern === 'sos';
  const vibrationMs = VIBRATION_MS[pattern];
  const speechText = speechFor(pattern, fromName, buzz.message);

  const tokens = (recipients ?? [])
    .map((r: any) => r.push_token as string)
    .filter((t: string) => typeof t === 'string' && t.startsWith('ExponentPushToken['));
  if (tokens.length === 0) return json({ ok: true, sent: 0, reason: 'no_tokens' });

  const data = {
    type: 'buzz',
    buzzId: buzz.id,
    groupId: buzz.group_id,
    groupType,
    fromUserId: buzz.from_user_id,
    fromName,
    pattern,
    vibrationMs,
    speechText,
    message: buzz.message,
  };

  const messages = tokens.map((to: string) => ({
    to,
    title: groupType === 'circle' ? `${fromName} · Friend Circle` : fromName,
    body: speechText,
    data,
    priority: 'high',
    channelId: isSos ? 'buzz-sos-v2' : 'buzz-normal-v2',
    sound: 'default',
    ttl: isSos ? 600 : 120,
  }));

  // ---- Dispatch in chunks ------------------------------------------------------
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const expoToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  if (expoToken) headers.Authorization = `Bearer ${expoToken}`;

  let sent = 0;
  const failures: unknown[] = [];
  const deadTokens: string[] = [];

  for (let i = 0; i < messages.length; i += EXPO_CHUNK) {
    const chunk = messages.slice(i, i + EXPO_CHUNK);
    try {
      const res = await fetch(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(chunk) });
      const payload = await res.json();
      const tickets: any[] = payload?.data ?? [];
      tickets.forEach((ticket, idx) => {
        if (ticket?.status === 'ok') {
          sent += 1;
        } else {
          failures.push(ticket);
          if (ticket?.details?.error === 'DeviceNotRegistered') deadTokens.push(chunk[idx].to);
        }
      });
    } catch (err) {
      failures.push({ error: String(err) });
    }
  }

  // Clean up tokens Expo says are no longer valid.
  if (deadTokens.length > 0) {
    await admin.from('profiles').update({ push_token: null }).in('push_token', deadTokens);
  }

  return json({ ok: true, sent, failed: failures.length, failures });
});
