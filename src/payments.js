// Geração de cobrança no gateway de pagamento.
//
// PAYMENT_MODE=link → usa o "checkoutUrl" fixo de cada plano (knowledge/planos.json)
// PAYMENT_MODE=api  → cria a cobrança na API do gateway (configurável pelo .env)
//
// Para um gateway com formato diferente, edite só a função createChargeApi().
import crypto from 'node:crypto';
import { setting } from './config.js';

const env = (k, d = '') => setting(k, d);

/** Lê um campo aninhado: get(obj, 'data.pix.qr_code') */
export function get(obj, dotPath) {
  return String(dotPath || '').split('.').filter(Boolean).reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function fillTemplate(tpl, vars) {
  // Substitui {{variavel}} mantendo números como números no JSON.
  return JSON.parse(
    tpl.replace(/"\{\{(\w+)\}\}"/g, (_, k) => JSON.stringify(vars[k] ?? null)).replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? '')),
  );
}

async function createChargeApi(plan, order) {
  const url = env('GATEWAY_CREATE_URL');
  if (!url) throw new Error('GATEWAY_CREATE_URL não configurado no .env');

  const vars = {
    ref: order.ref,
    amount: Number(plan.preco),
    amount_cents: Math.round(Number(plan.preco) * 100),
    description: plan.nome,
    plan_id: plan.id,
    phone: order.phone || '',
    name: order.name || 'Cliente',
    webhook_url: env('PUBLIC_URL') ? `${env('PUBLIC_URL').replace(/\/$/, '')}/webhook/pagamento?secret=${env('WEBHOOK_SECRET')}` : '',
  };
  const body = fillTemplate(
    env('GATEWAY_BODY', '{"amount":"{{amount_cents}}","description":"{{description}}","external_id":"{{ref}}","postback_url":"{{webhook_url}}"}'),
    vars,
  );

  const headers = { 'content-type': 'application/json' };
  const authHeader = env('GATEWAY_AUTH_HEADER', 'authorization');
  const authPrefix = env('GATEWAY_AUTH_PREFIX', 'Bearer ');
  if (env('GATEWAY_TOKEN')) headers[authHeader.toLowerCase()] = `${authPrefix}${env('GATEWAY_TOKEN')}`;

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gateway ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);

  const link = get(data, env('GATEWAY_LINK_FIELD', 'checkout_url'));
  const pix = get(data, env('GATEWAY_PIX_FIELD', ''));
  const gatewayId = get(data, env('GATEWAY_ID_FIELD', 'id'));
  if (!link && !pix) throw new Error(`Gateway não retornou link (campo "${env('GATEWAY_LINK_FIELD', 'checkout_url')}"): ${JSON.stringify(data).slice(0, 300)}`);
  return { link, pix, gatewayId };
}


// ---------- OmegaPay (Pix) ----------
// Docs: https://app.omegapayments.com.br/docs/v1/endpoint/pix/receive
const OMEGA_URL = 'https://app.omegapayments.com.br/api/v1/gateway/pix/receive';

function nationalPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  return d.length >= 10 ? d : '';
}

async function createChargeOmega(plan, order) {
  const pub = env('OMEGAPAY_PUBLIC_KEY');
  const sec = env('OMEGAPAY_SECRET_KEY');
  if (!pub || !sec) throw new Error('Chaves da OmegaPay não configuradas (painel → Pagamento)');
  const email = env('OMEGAPAY_EMAIL');
  if (!email) throw new Error('Defina o e-mail usado nas cobranças da OmegaPay (painel → Pagamento)');

  const publicUrl = env('PUBLIC_URL').replace(/\/$/, '');
  const client = { name: (order.name || '').trim().length >= 3 ? order.name.trim() : 'Cliente WhatsApp', email };
  const phone = nationalPhone(order.phone);
  if (phone) client.phone = phone;
  if (env('OMEGAPAY_DOCUMENT')) client.document = env('OMEGAPAY_DOCUMENT');

  const body = {
    identifier: order.ref,
    amount: Number(Number(plan.preco).toFixed(2)),
    client,
    products: [{ id: plan.id, name: plan.nome, quantity: 1, price: Number(Number(plan.preco).toFixed(2)), physical: false }],
    metadata: { provider: 'WhatsBot', orderId: order.ref },
  };
  if (publicUrl) {
    body.callbackUrl = `${publicUrl}/webhook/pagamento?secret=${encodeURIComponent(env('WEBHOOK_SECRET'))}`;
    body.isStrictWebhookToken = true;
  }

  const res = await fetch(env('OMEGAPAY_API_URL', OMEGA_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-public-key': pub, 'x-secret-key': sec },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status === 'FAILED' || !data.pix?.code) {
    const why = data.errorDescription || data.message || JSON.stringify(data.details || data).slice(0, 300);
    throw new Error(`OmegaPay ${res.status}: ${why}`);
  }
  return { link: null, pix: data.pix.code, qrImage: data.pix.image || null, gatewayId: data.transactionId, webhookToken: data.webhookToken || null };
}

export function newRef() {
  return `wb_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

/** Cria a cobrança e devolve { link, pix, gatewayId } */
export async function createCharge(plan, order) {
  const mode = env('PAYMENT_MODE', 'omegapay').toLowerCase();
  if (mode === 'omegapay') return createChargeOmega(plan, order);
  if (mode === 'api') return createChargeApi(plan, order);
  if (!plan.checkoutUrl) throw new Error(`Plano "${plan.id}" sem checkoutUrl em knowledge/planos.json`);
  return { link: plan.checkoutUrl, pix: null, gatewayId: null };
}

/** Interpreta o webhook do gateway → { ref, paid } */
export function parseWebhook(payload) {
  if (env('PAYMENT_MODE', 'omegapay').toLowerCase() === 'omegapay' || (payload?.event && payload?.transaction)) {
    const t = payload?.transaction || {};
    const status = String(t.status || '').toLowerCase();
    return {
      ref: t.identifier ? String(t.identifier) : null,
      gatewayId: t.id ? String(t.id) : null,
      status: payload?.event || status,
      paid: payload?.event === 'TRANSACTION_PAID' || status === 'completed',
      token: payload?.token || null,
    };
  }
  const ref = get(payload, env('WEBHOOK_REF_FIELD', 'external_id'));
  const gatewayId = get(payload, env('WEBHOOK_ID_FIELD', 'id'));
  const status = String(get(payload, env('WEBHOOK_STATUS_FIELD', 'status')) ?? '').toLowerCase();
  const paidValues = env('WEBHOOK_PAID_VALUES', 'paid,approved,completed,pago,aprovado').toLowerCase().split(',').map((s) => s.trim());
  return { ref: ref ? String(ref) : null, gatewayId: gatewayId ? String(gatewayId) : null, status, paid: paidValues.includes(status) };
}
