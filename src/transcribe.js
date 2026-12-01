// Transcrição de áudios (mensagens de voz) com o Whisper do Groq — usa a mesma chave GROQ_API_KEY.
// Plano gratuito: arquivos de até 25 MB.
import { setting } from './config.js';

const URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MAX_BYTES = 24 * 1024 * 1024;

/**
 * @param {Buffer} buf  áudio (ogg/opus do WhatsApp, mp3, m4a…)
 * @param {string} mime tipo do arquivo
 * @returns {Promise<string>} texto falado (vazio se não houver fala)
 */
export async function transcribeAudio(buf, mime = 'audio/ogg') {
  const key = setting('GROQ_API_KEY');
  if (!key) throw new Error('sem chave do Groq para transcrever áudio');
  if (!buf?.length) throw new Error('áudio vazio');
  if (buf.length > MAX_BYTES) throw new Error('áudio grande demais (máx. 25 MB)');
  const type = String(mime).split(';')[0] || 'audio/ogg';
  const ext = type.includes('mpeg') ? 'mp3' : type.includes('mp4') || type.includes('m4a') ? 'm4a' : type.includes('wav') ? 'wav' : 'ogg';
  const form = new FormData();
  form.append('file', new Blob([buf], { type }), `audio.${ext}`);
  form.append('model', setting('GROQ_WHISPER_MODEL', 'whisper-large-v3-turbo'));
  form.append('language', 'pt');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(URL, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(45000) }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    if (res.ok) {
      const data = await res.json();
      return String(data.text || '').trim();
    }
    const body = await res.text().catch(() => '');
    lastErr = new Error(`transcrição ${res.status}: ${body.slice(0, 160)}`);
    if (res.status === 429 || res.status >= 500 || res.status === 0) {
      const wait = Number((body.match(/try again in ([\d.]+)s/i) || [])[1]) || 3 * (attempt + 1);
      await new Promise((r) => setTimeout(r, Math.min(wait, 20) * 1000));
      continue;
    }
    break;
  }
  throw lastErr;
}
