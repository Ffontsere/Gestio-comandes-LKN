// ═══════════════════════════════════════════════════════════
// LKN Proxy Worker — v4
// Funcions: proxy API Anthropic + persistència KV + últim model Haiku
//
// Canvis respecte a la v3:
//  - GET /model: retorna l'últim Haiku actiu que llegeix PDF. Es consulta a Anthropic
//    un cop al dia i es guarda al KV (clau 'comandes_model').
//
// Canvis respecte a la v2:
//  - /api també exigeix la capçalera X-Auth-Token (abans només es mirava
//    l'origen, que qualsevol script pot falsejar).
//  - Si AUTH_TOKEN no està definit, tot es bloqueja (abans quedava obert).
//  - Comparació del token en temps constant.
//  - Mida màxima de la petició a /api: 20 MB.
//
// Variables d'entorn (Cloudflare → Worker → Settings → Variables and Secrets):
//   ANTHROPIC_API_KEY  → secret
//   AUTH_TOKEN         → secret (mai el posis al codi ni als comentaris)
//
// KV Namespace binding:
//   LKN_DATA
// ═══════════════════════════════════════════════════════════

const ALLOWED_ORIGINS = [
  'https://ffontsere.github.io',
  'http://localhost',
  'http://127.0.0.1',
];
const MAX_API_BODY = 20 * 1024 * 1024;
const MODEL_KEY = 'comandes_model';
const MODEL_FALLBACK = 'claude-haiku-5-5';
const MODEL_TTL = 24 * 60 * 60 * 1000;

// L'últim Haiku actiu que accepta PDF, segons la llista de models d'Anthropic
export function pickHaiku(models) {
  const when = m => Date.parse(m.created_at) || 0;
  const ok = (models || []).filter(m =>
    /^claude-haiku-[\w.-]+$/.test(m.id || '') &&
    (m.lifecycle == null || m.lifecycle === 'active') &&
    m.capabilities?.pdf_input?.supported !== false);
  ok.sort((a, b) => when(b) - when(a));
  return ok.length ? ok[0].id : null;
}

async function latestHaiku(env) {
  let saved = null;
  try { saved = JSON.parse(await env.LKN_DATA.get(MODEL_KEY)); } catch {}
  if (saved?.model && Date.now() - saved.checked < MODEL_TTL) return saved.model;
  try {
    const r = await fetch('https://api.anthropic.com/v1/models?limit=1000', {
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    });
    const model = r.ok ? pickHaiku((await r.json()).data) : null;
    if (model) {
      await env.LKN_DATA.put(MODEL_KEY, JSON.stringify({ model, checked: Date.now() }));
      return model;
    }
  } catch {}
  return saved?.model || MODEL_FALLBACK; // Anthropic no respon: l'últim conegut
}

function isAllowed(origin) {
  if (!origin) return false;
  return ALLOWED_ORIGINS.some(a => origin === a || origin.startsWith(a + ':'));
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Auth-Token',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonResponse(body, status, origin) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
  });
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] || 0) ^ (eb[i] || 0);
  return diff === 0;
}

function authorized(request, env) {
  if (!env.AUTH_TOKEN) return false; // sense secret configurat, no s'obre res
  return safeEqual(request.headers.get('X-Auth-Token') || '', env.AUTH_TOKEN);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(isAllowed(origin) ? origin : 'null') });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'GET' && path === '/health') {
      return jsonResponse(
        { status: 'ok', apiKey: !!env.ANTHROPIC_API_KEY, kv: !!env.LKN_DATA, authToken: !!env.AUTH_TOKEN, version: 4 },
        200,
        origin || '*'
      );
    }

    if (!isAllowed(origin)) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, origin);
    }

    if ((path === '/api' || path === '/model' || path.startsWith('/kv/')) && !authorized(request, env)) {
      return jsonResponse({ error: 'Unauthorized' }, 401, origin);
    }

    // ─── GET /model → últim Haiku ─────────────────────────
    if (request.method === 'GET' && path === '/model') {
      return jsonResponse({ model: await latestHaiku(env) }, 200, origin);
    }

    // ─── POST /api → Proxy a Anthropic ────────────────────
    if (request.method === 'POST' && path === '/api') {
      try {
        const len = Number(request.headers.get('Content-Length') || 0);
        if (len > MAX_API_BODY) return jsonResponse({ error: 'Payload too large' }, 413, origin);
        const body = await request.text();
        if (body.length > MAX_API_BODY) return jsonResponse({ error: 'Payload too large' }, 413, origin);
        const resp = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': env.ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
          },
          body,
        });
        const data = await resp.text();
        return new Response(data, {
          status: resp.status,
          headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
        });
      } catch (err) {
        return jsonResponse({ error: 'API proxy error: ' + err.message }, 502, origin);
      }
    }

    // ─── /kv/:key ─────────────────────────────────────────
    if (path.startsWith('/kv/')) {
      const key = decodeURIComponent(path.slice(4));
      if (!key || key.length > 200) {
        return jsonResponse({ error: 'Invalid key' }, 400, origin);
      }

      if (request.method === 'GET') {
        try {
          const value = await env.LKN_DATA.get(key);
          if (value === null) return jsonResponse({ key, value: null }, 200, origin);
          return new Response(JSON.stringify({ key, value: JSON.parse(value) }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
          });
        } catch (err) {
          return jsonResponse({ error: 'KV read error: ' + err.message }, 500, origin);
        }
      }

      if (request.method === 'PUT') {
        try {
          const body = await request.text();
          JSON.parse(body);
          await env.LKN_DATA.put(key, body);
          return jsonResponse({ ok: true, key }, 200, origin);
        } catch (err) {
          return jsonResponse({ error: 'KV write error: ' + err.message }, 500, origin);
        }
      }

      if (request.method === 'DELETE') {
        try {
          await env.LKN_DATA.delete(key);
          return jsonResponse({ ok: true, key }, 200, origin);
        } catch (err) {
          return jsonResponse({ error: 'KV delete error: ' + err.message }, 500, origin);
        }
      }
    }

    return jsonResponse({ error: 'Not found' }, 404, origin);
  },
};
