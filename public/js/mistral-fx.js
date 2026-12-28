// v0.21 : les petites animations du thème Mistral (kit de Paul) : une gerbe de pixels chauds quand on clique sur
// un bouton principal. Rien dans les autres thèmes, rien avec « réduire les animations ».
import { calm } from './fx.js';

const HEAT = ['--px-heat-1', '--px-heat-2', '--px-heat-3', '--px-heat-4', '--px-heat-5'];
const isMistral = () => (document.documentElement.dataset.theme || '').startsWith('mistral');

export function spark(x, y, n = 12, pow = 1) {
  if (calm() || !isMistral()) return;
  const layer = document.createElement('div');
  layer.className = 'px-sparks';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  let left = n;
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    const a = Math.random() * 6.28; const d = (18 + Math.random() * 34) * pow; const s = 3 + Math.floor(Math.random() * 4);
    p.style.cssText = `left:${x}px;top:${y}px;width:${s}px;height:${s}px;background:var(${HEAT[Math.floor(Math.random() * 5)]})`;
    layer.append(p);
    p.animate([{ translate: '0 0', opacity: 1 }, { translate: `${Math.cos(a) * d}px ${Math.sin(a) * d - 8}px`, opacity: 1, offset: 0.7 }, { translate: `${Math.cos(a) * d}px ${Math.sin(a) * d + 6}px`, opacity: 0 }],
      { duration: 420 + Math.random() * 260, easing: 'cubic-bezier(.2,.8,.4,1)' }).onfinish = () => { p.remove(); if (--left === 0) layer.remove(); };
  }
}

let on = false;
export function installMistralFx() {
  if (on) return;
  on = true;
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('.btn.primary, .chat-send, [data-spark]');
    if (!b || b.disabled || !isMistral()) return;
    const r = b.getBoundingClientRect();
    spark(e.clientX || r.left + r.width / 2, e.clientY || r.top + r.height / 2, 12, 0.9);
  });
}
