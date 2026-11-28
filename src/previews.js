// Prévias (fotos/vídeos curtos) que o agente pode enviar para criar desejo.
// Ficam em data/agents/<id>/previas/ com um índice previas.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MIME = {
  'image/jpeg': ['image', '.jpg'], 'image/png': ['image', '.png'], 'image/webp': ['image', '.webp'],
  'video/mp4': ['video', '.mp4'], 'video/quicktime': ['video', '.mov'], 'video/3gpp': ['video', '.3gp'],
};
export const MAX_PREVIEW_BYTES = 16 * 1024 * 1024; // limite do WhatsApp para vídeo é ~16 MB

const dirOf = (agentDir) => path.join(agentDir, 'previas');
const indexOf = (agentDir) => path.join(dirOf(agentDir), 'previas.json');

export function loadPreviews(agentDir) {
  try {
    const list = JSON.parse(fs.readFileSync(indexOf(agentDir), 'utf8'));
    return Array.isArray(list) ? list.filter((p) => fs.existsSync(path.join(dirOf(agentDir), p.arquivo))) : [];
  } catch {
    return [];
  }
}

function saveIndex(agentDir, list) {
  fs.mkdirSync(dirOf(agentDir), { recursive: true });
  fs.writeFileSync(indexOf(agentDir), JSON.stringify(list, null, 2));
}

export function addPreview(agentDir, { mime, dados, legenda = '', quando = '', unica = true }) {
  const kind = MIME[String(mime).toLowerCase()];
  if (!kind) throw new Error('Formato não suportado. Use JPG, PNG, WEBP, MP4 ou MOV.');
  const buf = Buffer.from(String(dados || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!buf.length) throw new Error('Arquivo vazio');
  if (buf.length > MAX_PREVIEW_BYTES) throw new Error('Arquivo maior que 16 MB (limite do WhatsApp)');
  const list = loadPreviews(agentDir);
  const id = `p${crypto.randomBytes(3).toString('hex')}`;
  const arquivo = id + kind[1];
  fs.mkdirSync(dirOf(agentDir), { recursive: true });
  fs.writeFileSync(path.join(dirOf(agentDir), arquivo), buf);
  const item = { id, tipo: kind[0], mime, arquivo, legenda: String(legenda).slice(0, 300), quando: String(quando).slice(0, 300), unica: unica !== false && unica !== 'false', criadaEm: Date.now() };
  list.push(item);
  saveIndex(agentDir, list);
  return item;
}

export function updatePreview(agentDir, id, patch) {
  const list = loadPreviews(agentDir);
  const p = list.find((x) => x.id === id);
  if (!p) throw new Error('Prévia não encontrada');
  if ('legenda' in patch) p.legenda = String(patch.legenda).slice(0, 300);
  if ('quando' in patch) p.quando = String(patch.quando).slice(0, 300);
  if ('unica' in patch) p.unica = patch.unica !== false && patch.unica !== 'false';
  saveIndex(agentDir, list);
  return p;
}

/** Remove a prévia do índice e move o arquivo para previas/removidas (não apaga). */
export function removePreview(agentDir, id) {
  const list = loadPreviews(agentDir);
  const p = list.find((x) => x.id === id);
  if (!p) throw new Error('Prévia não encontrada');
  const trash = path.join(dirOf(agentDir), 'removidas');
  fs.mkdirSync(trash, { recursive: true });
  try { fs.renameSync(path.join(dirOf(agentDir), p.arquivo), path.join(trash, p.arquivo)); } catch {}
  saveIndex(agentDir, list.filter((x) => x.id !== id));
}

export function previewFile(agentDir, id) {
  const p = loadPreviews(agentDir).find((x) => x.id === id);
  if (!p) return null;
  return { ...p, path: path.join(dirOf(agentDir), p.arquivo) };
}

export function previewsForPrompt(agentDir, sentIds = []) {
  const list = loadPreviews(agentDir).filter((p) => !sentIds.includes(p.id));
  if (!list.length) return '';
  return list.map((p) => `- id "${p.id}" (${p.tipo === 'video' ? 'vídeo' : 'foto'}): ${p.legenda || 'sem legenda'}${p.quando ? ` — usar quando: ${p.quando}` : ''}`).join('\n');
}
