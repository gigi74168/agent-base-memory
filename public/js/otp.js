// Code à 6 chiffres en cases : un vrai champ invisible posé sur les cases, pour garder
// le collage, la saisie auto des SMS et des gestionnaires de mots de passe (autocomplete one-time-code).
// Les cases suivent la valeur du champ ; « champ.value = '' » après une erreur fait trembler les cases.
import { T } from './i18n.js';
import { h } from './ui.js';

const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

// attrs : id, name, required… du champ. Renvoie le bloc à placer ; bloc.input est le champ.
export function otpField(attrs = {}, { length = 6, group = 3 } = {}) {
  const input = h('input', {
    class: 'otp-input', inputmode: 'numeric', pattern: `[0-9]{${length}}`, maxlength: String(length),
    autocomplete: 'one-time-code', spellcheck: 'false', 'aria-label': T('Code à 6 chiffres'), ...attrs,
  });
  const slots = Array.from({ length }, () => h('div', { class: 'otp-slot', 'aria-hidden': 'true' }, h('span', { class: 'otp-char' })));
  const row = h('div', { class: 'otp-row' });
  slots.forEach((s, i) => {
    if (i && group && i % group === 0) row.append(h('div', { class: 'otp-sep', 'aria-hidden': 'true' }));
    row.append(s);
  });
  const box = h('div', { class: 'otp', 'data-slot': 'input-otp' }, row, input);
  box.input = input;

  let last = '';
  const render = () => {
    const v = nativeValue.get.call(input);
    const focused = document.activeElement === input;
    const at = Math.min(v.length, length - 1);
    slots.forEach((s, i) => {
      const ch = v[i] || '';
      const c = s.firstChild;
      if (c.textContent !== ch) { c.textContent = ch; if (ch) { s.classList.remove('otp-pop'); void s.offsetWidth; s.classList.add('otp-pop'); } }
      s.classList.toggle('filled', !!ch);
      s.classList.toggle('active', focused && i === at && !(v.length === length && i < at));
      s.classList.toggle('caret', focused && i === v.length);
    });
    box.classList.toggle('full', v.length === length);
    last = v;
  };
  const shake = () => { box.classList.remove('error'); void box.offsetWidth; box.classList.add('error'); setTimeout(() => box.classList.remove('error'), 700); };

  // la valeur posée par le code (après une erreur, au retour du formulaire) redessine les cases
  Object.defineProperty(input, 'value', {
    configurable: true,
    get() { return nativeValue.get.call(this); },
    set(v) {
      const had = last.length === length;
      nativeValue.set.call(this, v);
      render();
      if (had && !v) shake();
    },
  });
  input.addEventListener('input', () => {
    const v = nativeValue.get.call(input);
    const clean = v.replace(/\D/g, '').slice(0, length);
    if (clean !== v) nativeValue.set.call(input, clean);
    render();
  });
  // le curseur reste à la fin : on ne peut pas taper au milieu par erreur
  const toEnd = () => { const n = nativeValue.get.call(input).length; try { input.setSelectionRange(n, n); } catch {} render(); };
  input.addEventListener('focus', toEnd);
  input.addEventListener('click', toEnd);
  input.addEventListener('keyup', toEnd);
  input.addEventListener('blur', render);
  // formulaire remis à zéro (form.reset())
  document.addEventListener('reset', (e) => { if (e.target.contains?.(input)) setTimeout(render); }, true);
  render();
  return box;
}
