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

export function newRef() {
  return `wb_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

/** Cria a cobrança e devolve { link, pix, gatewayId } */
export async function createCharge(plan, order) {
  const mode = env('PAYMENT_MODE', 'link').toLowerCase();
  if (mode === 'api') return createChargeApi(plan, order);
  if (!plan.checkoutUrl) throw new Error(`Plano "${plan.id}" sem checkoutUrl em knowledge/planos.json`);
  return { link: plan.checkoutUrl, pix: null, gatewayId: null };
}

/** Interpreta o webhook do gateway → { ref, paid } */
export function parseWebhook(payload) {
  const ref = get(payload, env('WEBHOOK_REF_FIELD', 'external_id'));
  const gatewayId = get(payload, env('WEBHOOK_ID_FIELD', 'id'));
  const status = String(get(payload, env('WEBHOOK_STATUS_FIELD', 'status')) ?? '').toLowerCase();
  const paidValues = env('WEBHOOK_PAID_VALUES', 'paid,approved,completed,pago,aprovado').toLowerCase().split(',').map((s) => s.trim());
  return { ref: ref ? String(ref) : null, gatewayId: gatewayId ? String(gatewayId) : null, status, paid: paidValues.includes(status) };
}
