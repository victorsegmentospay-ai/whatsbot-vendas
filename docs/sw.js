// Service worker do app de avisos: recebe as notificações push do bot,
// guarda o histórico no aparelho e o endereço atual do bot.
const VERSION = 'v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open('shell-' + VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== 'shell-' + VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

// app abre offline (o histórico fica salvo no aparelho)
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open('shell-' + VERSION).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))));
});

async function readStore() {
  const c = await caches.open('dados');
  const r = await c.match('/__store');
  return r ? r.json() : { eventos: [], base: '' };
}
async function writeStore(s) {
  const c = await caches.open('dados');
  await c.put('/__store', new Response(JSON.stringify(s), { headers: { 'content-type': 'application/json' } }));
}

self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let ev = {};
    try { ev = e.data ? e.data.json() : {}; } catch { ev = { titulo: 'Aviso do bot', corpo: e.data ? e.data.text() : '' }; }
    const s = await readStore();
    if (ev.base) s.base = ev.base;
    if (ev.id && !s.eventos.some((x) => x.id === ev.id)) s.eventos.unshift({ id: ev.id, tipo: ev.tipo, titulo: ev.titulo, corpo: ev.corpo, em: ev.em || Date.now(), agente: ev.agente });
    s.eventos = s.eventos.slice(0, 150);
    s.naoLidas = (s.naoLidas || 0) + 1;
    await writeStore(s);
    if (self.navigator && 'setAppBadge' in self.navigator) { try { await self.navigator.setAppBadge(s.naoLidas); } catch {} }
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ type: 'novo-evento' }));
    await self.registration.showNotification(ev.titulo || 'Aviso do bot', {
      body: ev.corpo || '',
      icon: 'icon-192.png',
      badge: 'icon-192.png',
      tag: ev.id || undefined,
      data: { url: './' },
      vibrate: ['venda', 'mimo', 'chamada'].includes(ev.tipo) ? [200, 100, 200, 100, 300] : [150],
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./');
  })());
});
