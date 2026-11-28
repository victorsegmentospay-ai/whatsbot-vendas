// Prévias (fotos/vídeos) que o agente pode enviar para criar desejo.
// Ficam em data/agents/<id>/previas/ com um índice previas.json.
// O sistema NÃO analisa o conteúdo das mídias: o agente só conhece a descrição
// escrita pelo dono no painel.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const MAX_PREVIEW_BYTES = 100 * 1024 * 1024; // 100 MB por arquivo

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

/** Descobre o tipo pelos primeiros bytes do arquivo (não depende do navegador). */
export function sniff(head, nome = '') {
  const b = head;
  const ascii = (s, e) => b.subarray(s, e).toString('latin1');
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { tipo: 'image', mime: 'image/jpeg', ext: '.jpg' };
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return { tipo: 'image', mime: 'image/png', ext: '.png' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { tipo: 'image', mime: 'image/webp', ext: '.webp' };
  if (ascii(0, 4) === 'GIF8') return { tipo: 'image', mime: 'image/gif', ext: '.gif' };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { tipo: 'webm' };
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12).toLowerCase();
    if (['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'heif', 'avif'].includes(brand)) return { tipo: 'heic' };
    if (brand.startsWith('3g')) return { tipo: 'video', mime: 'video/3gpp', ext: '.3gp' };
    if (brand.startsWith('qt')) return { tipo: 'video', mime: 'video/mp4', ext: '.mov' };
    return { tipo: 'video', mime: 'video/mp4', ext: '.mp4' };
  }
  // último recurso: extensão do nome
  const ext = path.extname(nome).toLowerCase();
  if (['.jpg', '.jpeg'].includes(ext)) return { tipo: 'image', mime: 'image/jpeg', ext: '.jpg' };
  if (['.mp4', '.m4v', '.mov'].includes(ext)) return { tipo: 'video', mime: 'video/mp4', ext };
  return null;
}

async function toJpeg(src, dest) {
  if (process.platform !== 'darwin') throw new Error('Foto HEIC: converta para JPG antes de enviar (no iPhone: Ajustes → Câmera → Formatos → Mais Compatível).');
  await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', '-Z', '2560', src, '--out', dest], { timeout: 60000 });
}

/** Diminui fotos muito grandes (só no Mac, com o sips nativo); o WhatsApp comprime de qualquer jeito. */
async function shrinkImage(file) {
  if (process.platform !== 'darwin') return;
  try { await run('sips', ['-Z', '2560', file], { timeout: 60000 }); } catch {}
}

/**
 * Recebe o arquivo em binário direto do request (sem base64) e grava em disco.
 * meta: { nome, legenda, quando, unica }
 */
export async function addPreviewFromStream(agentDir, req, meta = {}) {
  if (Number(req.headers?.['content-length'] || 0) > MAX_PREVIEW_BYTES) { req.resume(); throw new Error('Arquivo maior que 100 MB'); }
  const dir = dirOf(agentDir);
  fs.mkdirSync(dir, { recursive: true });
  const id = `p${crypto.randomBytes(3).toString('hex')}`;
  const tmp = path.join(dir, `.${id}.upload`);
  let size = 0;
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    let failed = false;
    const fail = (e) => { if (failed) return; failed = true; out.destroy(); req.destroy(); reject(e); };
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_PREVIEW_BYTES) fail(new Error('Arquivo maior que 100 MB'));
      else if (!out.write(c)) { req.pause(); out.once('drain', () => req.resume()); }
    });
    req.on('end', () => { if (!failed) out.end(); });
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => { if (!failed) resolve(); });
  }).catch((e) => { try { fs.rmSync(tmp, { force: true }); } catch {} throw e; });

  try {
    if (!size) throw new Error('Arquivo vazio');
    const fd = fs.openSync(tmp, 'r');
    const head = Buffer.alloc(32);
    fs.readSync(fd, head, 0, 32, 0);
    fs.closeSync(fd);
    let kind = sniff(head, meta.nome);
    if (!kind) throw new Error('Formato não reconhecido. Envie foto (JPG, PNG, WEBP, HEIC) ou vídeo (MP4, MOV).');
    if (kind.tipo === 'webm') throw new Error('Vídeo WEBM não toca no WhatsApp. Exporte em MP4 ou MOV.');
    let arquivo;
    if (kind.tipo === 'heic') {
      arquivo = `${id}.jpg`;
      await toJpeg(tmp, path.join(dir, arquivo));
      kind = { tipo: 'image', mime: 'image/jpeg', ext: '.jpg' };
    } else {
      arquivo = id + kind.ext;
      fs.renameSync(tmp, path.join(dir, arquivo));
      if (kind.tipo === 'image' && size > 5 * 1024 * 1024 && kind.mime !== 'image/gif') await shrinkImage(path.join(dir, arquivo));
    }
    const item = {
      id, tipo: kind.tipo, mime: kind.mime, arquivo,
      nome: String(meta.nome || '').slice(0, 120),
      legenda: String(meta.legenda || '').slice(0, 300),
      quando: String(meta.quando || '').slice(0, 300),
      unica: meta.unica !== false && meta.unica !== 'false',
      bytes: fs.statSync(path.join(dir, arquivo)).size,
      criadaEm: Date.now(),
    };
    const list = loadPreviews(agentDir);
    list.push(item);
    saveIndex(agentDir, list);
    return item;
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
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
  return list.map((p) => `- id "${p.id}" (${p.tipo === 'video' ? 'vídeo' : 'foto'}): ${p.legenda || 'prévia sem descrição'}${p.quando ? ` — usar quando: ${p.quando}` : ''}`).join('\n');
}
