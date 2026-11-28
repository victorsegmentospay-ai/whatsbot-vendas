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
      const t = Tunnel.quick(`http://localhost:${port}`);
      current = t;
      t.once('url', (url) => {
        log(`🌐 Endereço público do webhook: ${url}`);
        onUrl(url);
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
