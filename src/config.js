// Configuração em duas camadas:
//  - GLOBAL (data/settings.json): IA, pagamento, túnel, porta — vale para todos os agentes.
//  - POR AGENTE (data/agents/<id>/settings.json): nome, persona, idade, horários, mensagens.
// Ordem de prioridade: agente → global (painel) → .env → padrão.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

const SETTINGS_FILE = path.resolve('data', 'settings.json');
fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });

export const SETTINGS_FIELDS = [
  'OWNER_NUMBER',
  'AI_PROVIDER', 'AI_CONCURRENCY', 'GROQ_TPM', 'GROQ_RPM', 'GEMINI_RPM', 'GEMINI_TPM', 'GROQ_API_KEY', 'GROQ_MODEL', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'ANTHROPIC_API_KEY', 'AI_MODEL',
  'PAYMENT_MODE', 'CHECKOUT_MESSAGE', 'PIX_MESSAGE', 'AUTO_TUNNEL',
  'OMEGAPAY_PUBLIC_KEY', 'OMEGAPAY_SECRET_KEY', 'OMEGAPAY_EMAIL', 'OMEGAPAY_DOCUMENT', 'PUBLIC_URL', 'WEBHOOK_SECRET',
  'GATEWAY_CREATE_URL', 'GATEWAY_TOKEN', 'GATEWAY_AUTH_HEADER', 'GATEWAY_AUTH_PREFIX', 'GATEWAY_BODY',
  'GATEWAY_LINK_FIELD', 'GATEWAY_PIX_FIELD', 'GATEWAY_ID_FIELD',
  'WEBHOOK_REF_FIELD', 'WEBHOOK_ID_FIELD', 'WEBHOOK_STATUS_FIELD', 'WEBHOOK_PAID_VALUES',
  // padrões herdados pelos agentes:
  'WORK_HOURS', 'DEBOUNCE_SECONDS', 'HUMAN_PAUSE_HOURS', 'HISTORY_LIMIT', 'ONLY_UNKNOWN_CONTACTS',
  'AGE_GATE', 'AGE_GATE_MESSAGE', 'AGE_GATE_DENY_MESSAGE', 'BOT_NAME',
  // app do celular (gerados automaticamente)
  'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'APP_TOKEN',
];
export const SECRET_FIELDS = ['GROQ_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'GATEWAY_TOKEN', 'WEBHOOK_SECRET', 'OMEGAPAY_PUBLIC_KEY', 'OMEGAPAY_SECRET_KEY', 'VAPID_PRIVATE_KEY', 'APP_TOKEN'];

export const AGENT_FIELDS = [
  'BOT_NAME', 'PERSONA', 'OWNER_NUMBER', 'ACTIVE', 'LEARNING',
  'WORK_HOURS', 'DEBOUNCE_SECONDS', 'HUMAN_PAUSE_HOURS', 'HISTORY_LIMIT', 'ONLY_UNKNOWN_CONTACTS',
  'AGE_GATE', 'AGE_GATE_MESSAGE', 'AGE_GATE_DENY_MESSAGE', 'CHECKOUT_MESSAGE', 'PIX_MESSAGE', 'DOCUMENT_MESSAGE', 'NEGOTIATION', 'NEGOTIATION_MIN', 'PREVIEW_LIMIT', 'PREVIEW_DEFAULT',
];

let settings = {};
export function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { settings = {}; }
  return settings;
}
loadSettings();

export function saveSettings(patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (!SETTINGS_FIELDS.includes(k) || v === null || v === undefined) continue;
    settings[k] = String(v);
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

/** Valor global efetivo: painel → .env → padrão */
export function setting(key, def = '') {
  const v = settings[key];
  if (v !== undefined && v !== '') return v;
  const e = process.env[key];
  return e !== undefined && e !== '' ? e : def;
}

const num = (v, d) => (v !== '' && v !== undefined && !isNaN(Number(v)) ? Number(v) : d);

/** Cria um objeto de configuração a partir de uma função get(key, def). */
export function makeConfig(get) {
  return {
    get provider() { return get('AI_PROVIDER', 'groq').toLowerCase(); },
    get hasAnyKey() { return Boolean(get('GROQ_API_KEY') || get('GEMINI_API_KEY') || get('ANTHROPIC_API_KEY')); },
    get botName() { return get('BOT_NAME', 'Ana'); },
    get persona() { return get('PERSONA', ''); },
    get ownerNumber() { return get('OWNER_NUMBER').replace(/\D/g, ''); },
    get active() { return get('ACTIVE', 'true').toLowerCase() !== 'false'; },
    get learning() { return get('LEARNING', 'true').toLowerCase() !== 'false'; },
    get debounceMs() { return num(get('DEBOUNCE_SECONDS'), 8) * 1000; },
    get historyLimit() { return num(get('HISTORY_LIMIT'), 30); },
    get humanPauseMs() { return num(get('HUMAN_PAUSE_HOURS'), 12) * 3600 * 1000; },
    get onlyUnknown() { return get('ONLY_UNKNOWN_CONTACTS').toLowerCase() === 'true'; },
    get ageGate() { return get('AGE_GATE', 'true').toLowerCase() !== 'false'; },
    get ageGateMessage() {
      return get('AGE_GATE_MESSAGE', 'Oi! 😊 Antes da gente conversar: meu conteúdo é só para maiores de 18 anos. Você tem 18 anos ou mais? Responde *SIM* ou *NÃO*.');
    },
    get ageGateDenyMessage() { return get('AGE_GATE_DENY_MESSAGE', 'Tudo bem! Meu conteúdo é só para maiores de 18. Obrigada pela compreensão 💛'); },
    get checkoutMessage() { return get('CHECKOUT_MESSAGE', 'Aqui está seu link do *{plano}* ({preco}):\n{link}\n\nAssim que o pagamento cair, te mando o acesso aqui mesmo 💛'); },
    get pixMessage() { return get('PIX_MESSAGE', 'Prontinho! Aqui está o Pix do *{plano}* ({preco}) 💛\nÉ só copiar o código abaixo e colar no app do seu banco (Pix copia e cola).\nNo banco aparece o nome da plataforma que processa meus pagamentos, pode ficar tranquilo 🔒\nAssim que cair, o acesso chega aqui na hora, automático 😘'); },
    get previewDefault() { return get('PREVIEW_DEFAULT', ''); },
    get previewLimit() { const v = Number(get('PREVIEW_LIMIT', '1')); return v >= 0 ? Math.floor(v) : 1; },
    get negotiation() { return get('NEGOTIATION', 'true').toLowerCase() !== 'false'; },
    get negotiationMin() { const v = Number(String(get('NEGOTIATION_MIN', '5')).replace(',', '.')); return v > 0 ? v : 5; },
    get documentMessage() { return get('DOCUMENT_MESSAGE', 'Perfeito! Pra eu gerar seu Pix do *{plano}*, só preciso do seu CPF (é exigência do banco e fica só no pagamento) 💛 Me manda só os números?'); },
    get port() { return num(get('PORT'), 3333); },
    get adminPassword() { return get('ADMIN_PASSWORD'); },
    get workHours() {
      const m = get('WORK_HOURS').match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
      return m ? { start: Number(m[1]), end: Number(m[2]) } : null;
    },
  };
}

export const config = makeConfig(setting);

export function isWithinWorkHours(cfg = config, date = new Date()) {
  const wh = cfg.workHours;
  if (!wh) return true;
  const h = date.getHours();
  return wh.start <= wh.end ? h >= wh.start && h < wh.end : h >= wh.start || h < wh.end;
}
