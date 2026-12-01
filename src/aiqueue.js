// Fila de chamadas à IA, compartilhada por todos os agentes.
// - Respeita o limite por minuto de cada provedor (tokens e requisições).
// - Distribui entre Groq / Gemini / Claude conforme a capacidade livre.
// - Quando todos estão no limite, ESPERA (em vez de falhar) e tenta de novo.
// - Respostas a leads têm prioridade sobre tarefas de aprendizado.
import { setting } from './config.js';

const WINDOW = Number(process.env.AIQ_WINDOW_MS) || 60_000;
const num = (v, d) => (v !== '' && v !== undefined && !isNaN(Number(v)) && Number(v) > 0 ? Number(v) : d);

export const PRIORITY = { reply: 0, learning: 5 };

function limitsFor(name) {
  if (String(name).startsWith('groq')) return { tpm: num(setting('GROQ_TPM'), 7500), rpm: num(setting('GROQ_RPM'), 28) }; // por modelo
  if (name === 'gemini') return { tpm: num(setting('GEMINI_TPM'), 200000), rpm: num(setting('GEMINI_RPM'), 9) };
  return { tpm: num(setting('ANTHROPIC_TPM'), 40000), rpm: num(setting('ANTHROPIC_RPM'), 45) };
}

class Scheduler {
  constructor() {
    this.queue = [];
    this.running = 0;
    this.seq = 0;
    this.usage = {}; // provider -> [{ t, tokens }]
    this.cooldown = {}; // provider -> timestamp
    this.timer = null;
    this.stats = { concluidas: 0, falhas: 0, esperas429: 0, maiorEsperaMs: 0 };
  }

  get concurrency() { return num(setting('AI_CONCURRENCY'), 4); }

  prune(name, now) {
    const u = (this.usage[name] ||= []);
    while (u.length && now - u[0].t > WINDOW) u.shift();
    return u;
  }

  /** ms até o provedor ter capacidade para `est` tokens (0 = agora). */
  waitFor(name, est, now = Date.now()) {
    const cd = this.cooldown[name] || 0;
    const { tpm, rpm } = limitsFor(name);
    const u = this.prune(name, now);
    let wait = Math.max(0, cd - now);
    if (u.length >= rpm) wait = Math.max(wait, u[u.length - rpm].t + WINDOW - now);
    let used = u.reduce((s, x) => s + x.tokens, 0);
    if (used + est > tpm && u.length) {
      // quando liberam tokens suficientes?
      for (const x of u) {
        used -= x.tokens;
        if (used + est <= tpm) { wait = Math.max(wait, x.t + WINDOW - now); break; }
      }
    }
    return wait;
  }

  /**
   * Enfileira uma tarefa. task(provider) deve chamar a IA e devolver o resultado.
   * @returns {Promise<any>}
   */
  run(task, { providers, est, priority = PRIORITY.reply, maxWaitMs = 25 * 60_000 }) {
    return new Promise((resolve, reject) => {
      this.queue.push({ task, providers, est, priority, resolve, reject, seq: this.seq++, created: Date.now(), attempts: 0, maxWaitMs });
      this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
      this.pump();
    });
  }

  pump() {
    clearTimeout(this.timer);
    this.timer = null;
    const now = Date.now();
    let soonest = Infinity;
    for (let i = 0; i < this.queue.length && this.running < this.concurrency; ) {
      const job = this.queue[i];
      if (now - job.created > job.maxWaitMs) {
        this.queue.splice(i, 1);
        this.stats.falhas += 1;
        job.reject(job.lastErr || new Error('IA sem capacidade por muito tempo (fila cheia)'));
        continue;
      }
      let chosen = null;
      for (const p of job.providers) {
        const w = this.waitFor(p, job.est, now);
        if (w === 0) { chosen = p; break; }
        soonest = Math.min(soonest, w);
      }
      if (!chosen) { i += 1; continue; }
      this.queue.splice(i, 1);
      this.start(job, chosen);
    }
    if (this.queue.length && Number.isFinite(soonest)) this.timer = setTimeout(() => this.pump(), Math.max(250, soonest + 50));
  }

  async start(job, provider) {
    this.running += 1;
    const entry = { t: Date.now(), tokens: job.est };
    this.prune(provider, Date.now()).push(entry);
    try {
      const out = await job.task(provider);
      // corrige a reserva com o consumo real informado pela IA
      if (out && Number(out._tokens) > 0) entry.tokens = Number(out._tokens);
      this.stats.concluidas += 1;
      this.stats.maiorEsperaMs = Math.max(this.stats.maiorEsperaMs, Date.now() - job.created);
      job.resolve(out);
    } catch (e) {
      job.lastErr = e;
      job.attempts += 1;
      const is429 = /\b429\b|rate limit|quota|RESOURCE_EXHAUSTED/i.test(e.message);
      if (is429) {
        const m = e.message.match(/(?:try again|retry) in ((?:[\d.]+h)?(?:[\d.]+m(?!s))?(?:[\d.]+s)?)/i)?.[1] || '';
        const secs = ((Number(m.match(/([\d.]+)h/)?.[1]) || 0) * 3600 + (Number(m.match(/([\d.]+)m(?!s)/)?.[1]) || 0) * 60 + (Number(m.match(/([\d.]+)s/)?.[1]) || 0)) || (/in [\d.]+ms/i.test(e.message) ? 1 : 20);
        this.cooldown[provider] = Date.now() + (secs + 1) * 1000;
        this.stats.esperas429 += 1;
      } else {
        // instabilidade do provedor (sobrecarga/lentidão): tira ele da frente por 3 min para não atrasar as respostas
        const unstable = /\b50[23]\b|high demand|overloaded|unavailable|timeout|aborted/i.test(e.message);
        this.cooldown[provider] = Date.now() + (unstable ? 180_000 : 8000);
        console.warn(`⚠️  IA ${provider}: ${e.message.slice(0, 160)}`);
      }
      if (job.attempts < 8) {
        this.queue.unshift(job); // volta para o início da fila
        this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
      } else {
        this.stats.falhas += 1;
        job.reject(e);
      }
    } finally {
      this.running -= 1;
      this.pump();
    }
  }

  status() {
    return { naFila: this.queue.length, rodando: this.running, ...this.stats,
      cooldown: Object.fromEntries(Object.entries(this.cooldown).filter(([, t]) => t > Date.now()).map(([k, t]) => [k, Math.ceil((t - Date.now()) / 1000)])) };
  }

  pendingReplies() { return this.queue.filter((j) => j.priority === PRIORITY.reply).length + this.running; }
}

export const scheduler = new Scheduler();
