// Túnel público gratuito (Cloudflare Quick Tunnel) para o gateway conseguir
// avisar o bot quando um Pix for pago. Não precisa de conta nem configuração.
// O painel continua acessível só neste computador (veja server.js).
import fs from 'node:fs';

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);

export function startTunnel(port, onUrl) {
  let stopped = false;
  let current = null;

  async function run() {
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
      let url = null;
      let connected = false;
      let announced = false;
      const announce = () => {
        if (announced || !url || !connected) return;
        announced = true;
        log(`🌐 Endereço público do webhook: ${url}`);
        onUrl(url);
      };
      // Só divulga o endereço depois que a conexão com a Cloudflare estiver ativa.
      t.once('url', (u) => { url = u; announce(); });
      t.on('connected', () => { connected = true; announce(); });
      t.on('stderr', (line) => {
        if (/\bERR\b|failed|error/i.test(line) && !/Cannot determine default (configuration|origin)/i.test(line)) {
          log('⚠️  Túnel:', String(line).trim().slice(0, 200));
        }
      });
      t.on('error', (e) => log('⚠️  Túnel:', e.message));
      t.on('exit', (code) => {
        current = null;
        onUrl(null);
        if (stopped) return;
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
  const stop = () => { stopped = true; try { current?.stop(); } catch {} };
  process.on('exit', stop);
  return { stop };
}
