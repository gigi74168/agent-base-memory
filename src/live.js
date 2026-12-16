// Modifications en direct : flux d'événements (Server-Sent Events) envoyé aux appareils ouverts.
// Passe par Cloudflare et les proxys inverses (texte simple, ping toutes les 25 s pour garder la connexion).
export function liveStream(req, res, store, { map = null, author = (a) => a, stillAllowed = null } = {}) {
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  res.write('retry: 3000\n\n');
  send('hello', { revision: store.revision });
  const onChange = (ev) => {
    if (stillAllowed && !stillAllowed()) { res.end(); return; }
    const changes = map ? ev.changes.map(map).filter(Boolean) : ev.changes;
    if (!changes.length) return;
    send('change', { changes, author: author(ev.author), revision: ev.revision });
  };
  store.on('change', onChange);
  const ping = setInterval(() => {
    if (stillAllowed && !stillAllowed()) { res.end(); return; }
    res.write(': ping\n\n');
  }, 25000);
  ping.unref?.();
  const end = () => res.end();
  store.once('closing', end);
  const stop = () => { clearInterval(ping); store.off('change', onChange); store.off('closing', end); };
  req.on('close', stop);
  res.on('close', stop);
}
