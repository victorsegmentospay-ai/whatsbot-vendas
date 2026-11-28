// Túnel público gratuito (Cloudflare Quick Tunnel) para o gateway conseguir
// avisar o bot quando um Pix for pago. Não precisa de conta nem configuração.
// O painel continua acessível só neste computador (veja server.js).
//
// Vigia: túneis rápidos podem expirar ("Tunnel not found"). O bot testa o próprio
// endereço público periodicamente e recria o túnel sozinho quando ele morre.
import fs from 'node:fs';

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);
const HEALTH_EVERY_MS = 3 * 60 * 1000;
const DEAD_PATTERN = /tunnel not found|unauthorized|failed to register|no more connections active/i;

export function startTunnel(port, onUrl) {
  let stopped = false;
  let current = null;
  let currentUrl = null;
  let healthTimer = null;
  let healthFails = 0;
  let deadErrors = [];
  let lastErrLog = 0;
  let restarting = false;

  function restart(reason) {
    if (stopped || restarting) return;
    restarting = true;
    log(`🔁 Túnel indisponível (${reason}). Criando um novo...`);
    clearInterval(healthTimer);
    onUrl(null);
    try { current?.stop(); } catch {}
    current = null;
    currentUrl = null;
    setTimeout(() => { restarting = false; run(); }, 3000);
  }

  async function checkHealth() {
    if (!currentUrl || stopped) return;
    try {
      const r = await fetch(`${currentUrl}/health`, { signal: AbortSignal.timeout(15000) });
      if (r.ok) { healthFails = 0; return; }
      healthFails += 1;
    } catch {
      healthFails += 1;
    }
    if (healthFails >= 2) restart('não respondeu ao teste pela internet');
  }

  async function run() {
    if (stopped) return;
    try {
      const cf = await import('cloudflared');
      const { bin, install, Tunnel } = cf.default ?? cf;
      if (!fs.existsSync(bin)) {
        log('⬇️  Baixando o cloudflared (só na primeira vez)...');
        await install(bin);
      }
      // http2 (porta 443/TCP) funciona em redes que bloqueiam QUIC/UDP.
      const t = Tunnel.quick(`http://127.0.0.1:${port}`, { '--protocol': 'http2', '--no-autoupdate': true });
      current = t;
      healthFails = 0;
      deadErrors = [];
      let url = null;
      let connected = false;
      let announced = false;
      const announce = () => {
        if (announced || !url || !connected) return;
        announced = true;
        currentUrl = url;
        log(`🌐 Endereço público do webhook: ${url}`);
        onUrl(url);
        clearInterval(healthTimer);
        healthTimer = setInterval(checkHealth, HEALTH_EVERY_MS);
      };
      t.once('url', (u) => { url = u; announce(); });
      t.on('connected', () => { connected = true; announce(); });
      t.on('stderr', (line) => {
        const text = String(line);
        if (DEAD_PATTERN.test(text)) {
          const now = Date.now();
          deadErrors = deadErrors.filter((x) => now - x < 120000);
          deadErrors.push(now);
          if (deadErrors.length >= 3 && t === current) restart('túnel expirou na Cloudflare');
          return;
        }
        if (/\bERR\b/.test(text) && Date.now() - lastErrLog > 5 * 60 * 1000) {
          lastErrLog = Date.now();
          log('⚠️  Túnel:', text.trim().slice(0, 160));
        }
      });
      t.on('error', (e) => log('⚠️  Túnel:', e.message));
      t.on('exit', (code) => {
        if (t !== current) return; // túnel antigo, já substituído
        current = null;
        currentUrl = null;
        clearInterval(healthTimer);
        onUrl(null);
        if (stopped || restarting) return;
        log(`⚠️  Túnel caiu (código ${code}). Tentando de novo em 30s...`);
        setTimeout(run, 30000);
      });
    } catch (e) {
      log('⚠️  Não consegui abrir o túnel público:', e.message, '— tentando de novo em 60s');
      onUrl(null);
      if (!stopped) setTimeout(run, 60000);
    }
  }

  run();
  const stop = () => { stopped = true; clearInterval(healthTimer); try { current?.stop(); } catch {} };
  process.on('exit', stop);
  return { stop };
}
