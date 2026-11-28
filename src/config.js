// Configuração: o painel (data/settings.json) tem prioridade sobre o .env.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

const SETTINGS_FILE = path.resolve('data', 'settings.json');
fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });

// Campos editáveis pelo painel (chave = nome da variável do .env)
export const SETTINGS_FIELDS = [
  'BOT_NAME', 'OWNER_NUMBER', 'WORK_HOURS', 'DEBOUNCE_SECONDS', 'HUMAN_PAUSE_HOURS', 'HISTORY_LIMIT',
  'ONLY_UNKNOWN_CONTACTS', 'AGE_GATE', 'AGE_GATE_MESSAGE', 'AGE_GATE_DENY_MESSAGE',
  'AI_PROVIDER', 'GROQ_API_KEY', 'GROQ_MODEL', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'ANTHROPIC_API_KEY', 'AI_MODEL',
  'PAYMENT_MODE', 'CHECKOUT_MESSAGE', 'PIX_MESSAGE', 'AUTO_TUNNEL', 'OMEGAPAY_PUBLIC_KEY', 'OMEGAPAY_SECRET_KEY', 'OMEGAPAY_EMAIL', 'OMEGAPAY_DOCUMENT', 'PUBLIC_URL', 'WEBHOOK_SECRET',
  'GATEWAY_CREATE_URL', 'GATEWAY_TOKEN', 'GATEWAY_AUTH_HEADER', 'GATEWAY_AUTH_PREFIX', 'GATEWAY_BODY',
  'GATEWAY_LINK_FIELD', 'GATEWAY_PIX_FIELD', 'GATEWAY_ID_FIELD',
  'WEBHOOK_REF_FIELD', 'WEBHOOK_ID_FIELD', 'WEBHOOK_STATUS_FIELD', 'WEBHOOK_PAID_VALUES',
];
export const SECRET_FIELDS = ['GROQ_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'GATEWAY_TOKEN', 'WEBHOOK_SECRET', 'OMEGAPAY_PUBLIC_KEY', 'OMEGAPAY_SECRET_KEY'];

let settings = {};
export function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { settings = {}; }
  return settings;
}
loadSettings();

export function saveSettings(patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (!SETTINGS_FIELDS.includes(k)) continue;
    if (v === null || v === undefined) continue;
    settings[k] = String(v);
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

/** Valor efetivo: painel → .env → padrão */
export function setting(key, def = '') {
  const v = settings[key];
  if (v !== undefined && v !== '') return v;
  const e = process.env[key];
  return e !== undefined && e !== '' ? e : def;
}

const num = (v, d) => (v !== '' && !isNaN(Number(v)) ? Number(v) : d);

export const config = {
  get provider() { return setting('AI_PROVIDER', 'groq').toLowerCase(); },
  get hasAnyKey() { return Boolean(setting('GROQ_API_KEY') || setting('GEMINI_API_KEY') || setting('ANTHROPIC_API_KEY')); },
  get botName() { return setting('BOT_NAME', 'Ana'); },
  get knowledgeFile() { return setting('KNOWLEDGE_FILE', 'oferta.md'); },
  get ownerNumber() { return setting('OWNER_NUMBER').replace(/\D/g, ''); },
  get debounceMs() { return num(setting('DEBOUNCE_SECONDS'), 6) * 1000; },
  get historyLimit() { return num(setting('HISTORY_LIMIT'), 20); },
  get humanPauseMs() { return num(setting('HUMAN_PAUSE_HOURS'), 12) * 3600 * 1000; },
  get onlyUnknown() { return setting('ONLY_UNKNOWN_CONTACTS').toLowerCase() === 'true'; },
  get ageGate() { return setting('AGE_GATE', 'true').toLowerCase() !== 'false'; },
  get ageGateMessage() {
    return setting('AGE_GATE_MESSAGE', 'Oi! 😊 Antes de continuar: meu conteúdo é só para maiores de 18 anos. Você confirma que tem 18 anos ou mais? Responda *SIM* ou *NÃO*.');
  },
  get ageGateDenyMessage() { return setting('AGE_GATE_DENY_MESSAGE', 'Tudo bem! Meu conteúdo é só para maiores de 18. Obrigada pela compreensão 💛'); },
  get checkoutMessage() { return setting('CHECKOUT_MESSAGE', 'Aqui está seu link para o *{plano}* ({preco}):\n{link}\n\nAssim que o pagamento cair, te mando o acesso aqui mesmo 💛'); },
  get pixMessage() { return setting('PIX_MESSAGE', 'AUTO_TUNNEL', 'Pronto! Aqui está o Pix do *{plano}* ({preco}) 😏\nÉ só copiar o código abaixo e colar no app do seu banco. Assim que cair, te mando o acesso na hora 🔥'); },
  get port() { return num(setting('PORT'), 3000); },
  get adminPassword() { return setting('ADMIN_PASSWORD'); },
  get workHours() {
    const m = setting('WORK_HOURS').match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
    return m ? { start: Number(m[1]), end: Number(m[2]) } : null;
  },
};

export function isWithinWorkHours(date = new Date()) {
  const wh = config.workHours;
  if (!wh) return true;
  const h = date.getHours();
  return wh.start <= wh.end ? h >= wh.start && h < wh.end : h >= wh.start || h < wh.end;
}
