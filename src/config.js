import 'dotenv/config';

const num = (v, d) => (v !== undefined && v !== '' && !isNaN(Number(v)) ? Number(v) : d);

function parseHours(v) {
  if (!v) return null;
  const m = String(v).match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
  return m ? { start: Number(m[1]), end: Number(m[2]) } : null;
}

export const config = {
  apiKey: process.env.ANTHROPIC_API_KEY,
  model: process.env.AI_MODEL || 'claude-haiku-5-5',
  botName: process.env.BOT_NAME || 'Ana',
  knowledgeFile: process.env.KNOWLEDGE_FILE || 'oferta.md',
  ownerNumber: (process.env.OWNER_NUMBER || '').replace(/\D/g, ''),
  debounceMs: num(process.env.DEBOUNCE_SECONDS, 6) * 1000,
  historyLimit: num(process.env.HISTORY_LIMIT, 20),
  humanPauseMs: num(process.env.HUMAN_PAUSE_HOURS, 12) * 3600 * 1000,
  onlyUnknown: String(process.env.ONLY_UNKNOWN_CONTACTS).toLowerCase() === 'true',
  workHours: parseHours(process.env.WORK_HOURS),
};

export function isWithinWorkHours(date = new Date()) {
  const wh = config.workHours;
  if (!wh) return true;
  const h = date.getHours();
  return wh.start <= wh.end ? h >= wh.start && h < wh.end : h >= wh.start || h < wh.end;
}
