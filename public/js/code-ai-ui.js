// Réglages › Éditeur › Prédiction de code : fournisseur d'IA (Ollama, OpenAI, ElephantPool, OpenRouter, OpenCode…),
// adresse, clé, modèle, bouton Tester. La clé part au serveur et n'en revient jamais.
import { T } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast, passwordField } from './ui.js';
import { resetAiStatus } from './editors/predict.js';

const PROVIDER_HELP = {
  ollama: () => T('Ton serveur Ollama, chez toi. Rien ne sort de ton réseau. Les modèles de code (qwen2.5-coder, codellama, starcoder2…) voient le code avant et après le curseur.'),
  openai: () => T('Clé sur platform.openai.com. Payant à l\'usage : ton code est envoyé à OpenAI.'),
  elephantpool: () => T('Clé sur elephantpool.ai. Ton code est envoyé à ElephantPool.'),
  openrouter: () => T('Clé sur openrouter.ai, des centaines de modèles (certains gratuits). Ton code est envoyé à OpenRouter.'),
  opencode: () => T('Clé de l\'API OpenCode (opencode.ai). Ton code est envoyé à OpenCode.'),
  custom: () => T('Toute API compatible OpenAI : LM Studio, LiteLLM, vLLM… Donne l\'adresse qui finit par /v1.'),
};

export function codeAiPanel() {
  const box = h('div', { class: 'code-ai-box' }, h('p', { class: 'empty', style: { padding: 0 }, text: T('Chargement…') }));
  let st = null;
  let provider = 'ollama';
  const urlIn = h('input', { class: 'input', id: 'cai-url', type: 'url', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false' });
  const keyIn = h('input', { class: 'input', id: 'cai-key', type: 'password', autocomplete: 'off', spellcheck: 'false' });
  const modelIn = h('input', { class: 'input', id: 'cai-model', autocapitalize: 'off', spellcheck: 'false', list: 'cai-models', placeholder: T('ex : qwen2.5-coder:1.5b') });
  const modelList = h('datalist', { id: 'cai-models' });
  const help = h('p', { class: 'empty code-ai-help', style: { padding: 0 } });
  const result = h('p', { class: 'render-line code-ai-result', 'aria-live': 'polite' });
  const keyField = h('div', { class: 'field' }, h('label', { for: 'cai-key', text: T('Clé API') }), passwordField(keyIn));
  const clearKeyBtn = h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
    try { st = await api('PUT', '/api/v1/code-ai', { body: { clearKey: true } }); resetAiStatus(); draw(); toast(T('Clé effacée')); } catch (e) { toast(T(e.message), { err: true }); }
  } }, T('Effacer la clé'));
  const chips = h('div', { class: 'lang-picker code-ai-providers', role: 'radiogroup', 'aria-label': T('Fournisseur') });
  const onSwitch = h('input', { type: 'checkbox', id: 'cai-on', });

  const form = () => ({ provider, url: urlIn.value.trim(), model: modelIn.value.trim(), ...(keyIn.value.trim() ? { key: keyIn.value.trim() } : {}) });
  const info = (p) => st.providers.find((x) => x.id === p) || st.providers[0];

  function syncProvider() {
    const p = info(provider);
    chips.querySelectorAll('.lang-chip').forEach((c) => { const on = c.dataset.provider === provider; c.classList.toggle('on', on); c.setAttribute('aria-checked', String(on)); });
    urlIn.placeholder = p.url || 'https://…/v1';
    help.textContent = PROVIDER_HELP[provider]?.() || '';
    const sameAsSaved = provider === st.provider;
    keyIn.placeholder = sameAsSaved && st.hasKey ? T('Clé enregistrée (laisse vide pour la garder)') : (p.needsKey ? T('Colle ta clé ici') : T('Facultatif'));
    clearKeyBtn.hidden = !(sameAsSaved && st.hasKey);
  }

  function draw() {
    if (st.source === 'env') {
      const p = info(st.provider);
      box.replaceChildren(
        h('p', { class: 'render-line' }, h('span', { class: `badge ${st.ready ? 'ok' : 'err'}`, text: st.ready ? T('prête') : T('incomplète') }), ' ',
          h('span', { text: T('Réglée par les variables CODE_AI_… du conteneur : {provider}, modèle {model}.', { provider: p?.name || st.provider, model: st.model || '?' }) })),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, testBtn()), result);
      return;
    }
    provider = provider && st.providers.some((x) => x.id === provider) && box.dataset.drawn ? provider : st.provider;
    box.dataset.drawn = '1';
    chips.replaceChildren(...st.providers.map((p) => h('button', { type: 'button', role: 'radio', class: 'lang-chip', 'data-provider': p.id, onclick: () => {
      if (provider === p.id) return;
      provider = p.id;
      urlIn.value = provider === st.provider ? (st.url === info(provider).url ? '' : st.url) : '';
      modelIn.value = provider === st.provider ? (st.model || '') : '';
      keyIn.value = '';
      modelList.replaceChildren();
      syncProvider();
    } }, T(p.name))));
    if (!urlIn.value && st.url !== info(st.provider).url) urlIn.value = st.url || '';
    if (!modelIn.value) modelIn.value = st.model || '';
    onSwitch.checked = st.enabled;
    syncProvider();
    const save = h('button', { class: 'btn primary', type: 'submit' }, ico('check'), T('Enregistrer'));
    const loadModels = h('button', { class: 'btn ghost small', type: 'button', onclick: async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try {
        const r = await api('POST', '/api/v1/code-ai/models', { body: form() });
        modelList.replaceChildren(...r.models.map((m) => h('option', { value: m })));
        toast(r.models.length ? T('{n} modèles trouvés : choisis-en un dans la liste', { n: r.models.length }) : T('Aucun modèle trouvé'));
        modelIn.focus();
      } catch (ex) { toast(T(ex.message), { err: true }); } finally { b.disabled = false; }
    } }, ico('download', 'ic-s'), T('Charger les modèles'));
    const f = h('form', { class: 'code-ai-form' },
      h('div', { class: 'field' }, h('label', { text: T('Fournisseur') }), chips),
      help,
      h('div', { class: 'field' }, h('label', { for: 'cai-url', text: T('Adresse') }), urlIn, h('small', { class: 'code-ai-hint', text: T('Laisse vide pour l\'adresse par défaut.') })),
      keyField, clearKeyBtn,
      h('div', { class: 'field' }, h('label', { for: 'cai-model', text: T('Modèle') }), modelIn, modelList, loadModels),
      h('label', { class: 'remember-row', for: 'cai-on' }, onSwitch, h('span', { text: T('Activer le texte grisé de l\'IA') })),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, save, testBtn()),
      result);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      save.disabled = true;
      try {
        st = await api('PUT', '/api/v1/code-ai', { body: { ...form(), enabled: onSwitch.checked } });
        keyIn.value = '';
        resetAiStatus();
        draw();
        toast(st.enabled && !st.ready ? T('Enregistré, mais il manque le modèle ou la clé') : T('Réglage enregistré'));
      } catch (ex) { toast(T(ex.message), { err: true }); } finally { save.disabled = false; }
    });
    box.replaceChildren(f);
  }

  function testBtn() {
    return h('button', { class: 'btn', type: 'button', 'data-test': 'code-ai', onclick: async (e) => {
      const b = e.currentTarget; b.disabled = true;
      result.replaceChildren(h('span', { text: T('Test en cours…') }));
      try {
        const r = await api('POST', '/api/v1/code-ai/test', { body: st.source === 'env' ? {} : form() });
        result.replaceChildren(h('span', { class: 'badge ok', text: T('ça marche') }), ' ',
          h('span', { text: T('{model} a répondu en {ms} ms : « {text} »', { model: r.model, ms: r.ms, text: (r.text || '').replace(/\s+/g, ' ').trim().slice(0, 60) || '…' }) }));
      } catch (ex) {
        result.replaceChildren(h('span', { class: 'badge err', text: T('erreur') }), ' ', h('span', { text: T(ex.message) + (ex.body?.detail ? ` (${ex.body.detail})` : '') }));
      } finally { b.disabled = false; }
    } }, ico('bolt'), T('Tester'));
  }

  api('GET', '/api/v1/code-ai').then((s) => { st = s; draw(); }).catch((e) => box.replaceChildren(h('p', { class: 'empty', text: T(e.message) })));
  return box;
}
