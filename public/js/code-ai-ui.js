// Réglages › Éditeur › Prédiction de code : fournisseur d'IA (Ollama, OpenAI, ElephantPool, OpenRouter, OpenCode…),
// adresse, clé, modèle, bouton Tester. La clé part au serveur et n'en revient jamais.
import { T } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast, passwordField } from './ui.js';
import { resetAiStatus } from './editors/predict.js';
import { llamaCard } from './llama-ui.js';

const PROVIDER_HELP = {
  ollama: () => T('Ton serveur Ollama, chez toi. Rien ne sort de ton réseau. Les modèles de code (qwen2.5-coder, codellama, starcoder2…) voient le code avant et après le curseur.'),
  llamacpp: () => T('Ton serveur llama.cpp (llama-server), chez toi. Rien ne sort de ton réseau. Adresse avec ou sans /v1 ; clé seulement si tu l\'as lancé avec --api-key. L\'appli lit son vrai contexte et sa vraie vitesse.'),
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
  // v0.18.5 : état en direct du serveur llama.cpp
  const llama = llamaCard({ form: () => (st.source === 'env' ? {} : form()),
    onInfo: (i) => { if (st.source !== 'env' && !modelIn.value && !i.router && i.model?.id) modelIn.value = i.model.id; },
    onPick: (id) => { modelIn.value = id; llama.refresh(); } });
  for (const x of [urlIn, keyIn, modelIn]) x.addEventListener('change', () => { if (provider === 'llamacpp') llama.refresh(); });
  let llamaOn = false;
  function syncLlama() {
    const on = provider === 'llamacpp';
    llama.el.hidden = !on;
    if (on && !llamaOn) llama.refresh(); else if (!on) llama.stop();
    llamaOn = on;
  }
  const info = (p) => st.providers.find((x) => x.id === p) || st.providers[0];

  function syncProvider() {
    const p = info(provider);
    chips.querySelectorAll('.lang-chip').forEach((c) => { const on = c.dataset.provider === provider; c.classList.toggle('on', on); c.setAttribute('aria-checked', String(on)); });
    urlIn.placeholder = p.url || 'https://…/v1';
    help.textContent = PROVIDER_HELP[provider]?.() || '';
    const sameAsSaved = provider === st.provider;
    keyIn.placeholder = sameAsSaved && st.hasKey ? T('Clé enregistrée (laisse vide pour la garder)') : (p.needsKey ? T('Colle ta clé ici') : T('Facultatif'));
    clearKeyBtn.hidden = !(sameAsSaved && st.hasKey);
    syncLlama();
  }

  function draw() {
    if (st.source === 'env') {
      const p = info(st.provider);
      box.replaceChildren(
        h('p', { class: 'render-line' }, h('span', { class: `badge ${st.ready ? 'ok' : 'err'}`, text: st.ready ? T('prête') : T('incomplète') }), ' ',
          h('span', { text: T('Réglée par les variables CODE_AI_… du conteneur : {provider}, modèle {model}.', { provider: p?.name || st.provider, model: st.model || '?' }) })),
        llama.el,
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, testBtn()), result);
      provider = st.provider;
      syncLlama();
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
      llama.el,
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
        llamaOn = false; // relit le serveur avec les réglages enregistrés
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

// Réglages › Paramètres supplémentaires › Chatbot IA : même fournisseur que la prédiction,
// avec un modèle à part si tu veux (un plus gros pour discuter).
export function chatAiPanel({ onOpen } = {}) {
  const box = h('div', { class: 'code-ai-box chat-ai-box' }, h('p', { class: 'empty', style: { padding: 0 }, text: T('Chargement…') }));
  const onSwitch = h('input', { type: 'checkbox', id: 'chat-on' });
  const modelIn = h('input', { class: 'input', id: 'chat-model', autocapitalize: 'off', spellcheck: 'false', list: 'chat-models' });
  const fbIn = h('input', { class: 'input', id: 'chat-fallback', autocapitalize: 'off', spellcheck: 'false', list: 'chat-models', placeholder: T('aucun') });
  const modelList = h('datalist', { id: 'chat-models' });
  const result = h('p', { class: 'render-line code-ai-result', 'aria-live': 'polite' });
  const webOn = h('input', { type: 'checkbox', id: 'chat-web-on' });
  const thinkOn = h('input', { type: 'checkbox', id: 'chat-think-on', 'data-chat-think': '' });
  const webIn = h('input', { class: 'input', id: 'chat-web-url', type: 'url', autocapitalize: 'off', spellcheck: 'false', placeholder: 'http://192.168.1.20:8080' });
  const webResult = h('p', { class: 'render-line web-result', 'aria-live': 'polite' });
  // clé Tavily (facultative) : gardée sur le serveur, jamais renvoyée au navigateur
  const tavIn = h('input', { class: 'input', id: 'chat-web-key', type: 'password', autocomplete: 'off', spellcheck: 'false', 'data-web-key': '' });
  // v0.18.6 : le moteur de recherche web se choisit, et seuls ses réglages s'affichent
  const engineSel = h('select', { class: 'input', id: 'chat-web-engine', 'data-web-engine': '' },
    h('option', { value: 'builtin', text: T('Intégré : Tavily et Wikipédia') }),
    h('option', { value: 'keenable', text: T('Keenable et Wikipédia') }),
    h('option', { value: 'searxng', text: T('Mon SearXNG') }));
  const keeIn = h('input', { class: 'input', id: 'chat-keenable-key', type: 'password', autocomplete: 'off', spellcheck: 'false', 'data-keenable-key': '' });
  let st = null;

  async function testWeb(b) {
    if (engineSel.value === 'searxng' && !webIn.value.trim()) { toast(T('Écris d\'abord l\'adresse de ton SearXNG'), { err: true }); webIn.focus(); return; }
    b.disabled = true;
    webResult.replaceChildren(h('span', { text: T('Test en cours…') }));
    try {
      const r = await api('POST', '/api/v1/code-ai/web-test', { body: { engine: engineSel.value, url: engineSel.value === 'searxng' ? webIn.value.trim() : '', ...(keeIn.value.trim() ? { keenableKey: keeIn.value.trim() } : {}), ...(tavIn.value.trim() ? { webKey: tavIn.value.trim() } : {}) } });
      webResult.replaceChildren(h('span', { class: 'badge ok', text: T('ça marche') }), ' ',
        h('span', { text: T('{n} résultats en {ms} ms', { n: r.count, ms: r.ms }) + (r.first ? ` : « ${r.first} »` : '') }));
      // moteur intégré : lequel répond depuis ton serveur
      if (r.engines) {
        const row = (name, e) => h('li', {}, h('span', { class: `badge ${e?.count ? 'ok' : 'err'}`, text: e?.count ? T('ok') : T('bloqué') }), ` ${name} : `,
          h('span', { text: e?.count ? T('{n} résultats', { n: e.count }) : e?.status ? T('réponse {s}, aucun résultat', { s: e.status }) : T('injoignable') }));
        webResult.append(h('ul', { class: 'web-engines' },
          ...(r.engines.tavily ? [row(r.engines.tavily.key ? T('Tavily (ta clé)') : T('Tavily (sans clé)'), r.engines.tavily)] : []),
          ...(r.engines.keenable ? [row(r.engines.keenable.key ? T('Keenable (ta clé)') : T('Keenable (sans clé)'), r.engines.keenable)] : []),
          row('Wikipédia', r.engines.wikipedia), row('DuckDuckGo', r.engines.duckduckgo), row('DuckDuckGo lite', r.engines.duckduckgoLite)));
      }
      // ton SearXNG : ses moteurs qui répondent, ceux en panne, et ce qu'il vaut mieux changer (v0.18.5)
      if (r.searxng) {
        const { version, engines, down, tips } = r.searxng;
        const line = (kind, badge, text) => h('li', {}, h('span', { class: `badge ${kind}`, text: badge }), h('span', { text }));
        webResult.append(h('ul', { class: 'web-engines', 'data-searxng': '' },
          engines.length ? line('ok', T('moteurs'), engines.join(', ') + (version ? ` (SearXNG ${version})` : '')) : null,
          ...down.map((d) => line('err', T('en panne'), d.name + (d.why ? ` : ${d.why}` : ''))),
          ...tips.map((t) => line('', T('conseil'), T(t)))));
      }
    } catch (ex) {
      webResult.replaceChildren(h('span', { class: 'badge err', text: T('erreur') }), ' ', h('span', { text: T(ex.message) }));
    } finally { b.disabled = false; }
  }

  async function test(b) {
    b.disabled = true;
    result.replaceChildren(h('span', { text: T('Test en cours…') }));
    const t0 = Date.now();
    try {
      const res = await fetch('/api/v1/ai/chat', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-ABM': '1' }, body: JSON.stringify({ mode: 'code', retryThink: true, context: { path: 'test.txt', content: '' }, messages: [{ role: 'user', content: 'Reply with just: OK' }] }) });
      if (!res.ok) { const j = await res.json().catch(() => ({})); throw Object.assign(new Error(j.message || `HTTP ${res.status}`), { detail: j.detail }); }
      let text = '';
      let model = '';
      let thought = '';
      let info = null;
      for (const line of (await res.text()).split('\n')) {
        if (!line.trim()) continue;
        const o = JSON.parse(line);
        if (o.type === 'delta') text += o.text;
        if (o.type === 'think') thought += o.text;
        if (o.type === 'meta') model = o.model;
        if (o.type === 'done') info = o.think || null;
        if (o.type === 'error') throw Object.assign(new Error(o.message), { detail: o.detail });
      }
      result.replaceChildren(h('span', { class: 'badge ok', text: T('ça marche') }), ' ',
        h('span', { text: T('{model} a répondu en {ms} ms : « {text} »', { model, ms: Date.now() - t0, text: text.replace(/\s+/g, ' ').trim().slice(0, 60) || '…' }) }),
        st?.chatThink !== false ? h('span', { class: `badge ${thought ? 'ok' : ''}`, 'data-think-result': thought ? 'yes' : 'no', style: { marginLeft: '6px' }, text: thought ? (info?.tag === 'ok' ? T('réflexion reçue (balise Gemma 4)') : T('réflexion reçue')) : T('pas de réflexion') }) : null,
        st?.chatThink !== false && !thought ? thinkWhy(info) : null);
    } catch (ex) {
      result.replaceChildren(h('span', { class: 'badge err', text: T('erreur') }), ' ', h('span', { text: T(ex.message) + (ex.detail ? ` (${ex.detail})` : '') }));
    } finally { b.disabled = false; }
  }
  // pourquoi le modèle n'a pas renvoyé de réflexion
  function thinkWhy(info) {
    if (!info) return null;
    const sent = info.params?.length ? info.params.join(', ') : '–';
    const got = info.fields?.length ? info.fields.join(', ') : '–';
    let why;
    if (info.refused) why = T('Le fournisseur a refusé le mode réflexion (erreur {status}), la réponse est venue sans : {detail}', { status: info.refused.status, detail: info.refused.detail || '…' });
    else if (!info.asked) why = T('Mode réflexion pas demandé pour ce modèle.');
    else why = T('Mode réflexion demandé, mais le fournisseur n\'a rien renvoyé : il ignore l\'option pour ce modèle (ou le modèle ne réfléchit pas).');
    // v0.14 : ce que la passerelle dit d'elle-même (paramètres ignorés, modèles qui savent réfléchir)
    const extra = [];
    if (info.ignored?.length) extra.push(T('Le fournisseur dit ignorer : {list}.', { list: info.ignored.join(', ') }));
    if (info.caps?.reasoning === false) {
      extra.push(info.caps.reasoningModels?.length
        ? T('Chez ce fournisseur, ce modèle n\'est pas marqué « Reasoning ». Modèles qui réfléchissent en ce moment : {list}.', { list: info.caps.reasoningModels.join(', ') })
        : T('Chez ce fournisseur, ce modèle n\'est pas marqué « Reasoning » : il ne réfléchit pas.'));
    }
    if (info.tag === 'leak') extra.push(T('La balise de réflexion de Gemma 4 a été essayée, mais le fournisseur efface ses balises : elle ne sera plus envoyée.'));
    else if (info.tag === 'none') extra.push(T('La balise de réflexion de Gemma 4 a été essayée aussi, sans effet chez ce fournisseur.'));
    return h('div', { class: 'think-why', 'data-think-why': info.refused ? 'refused' : info.asked ? 'ignored' : 'off', style: { marginTop: '6px', fontSize: '12.5px', color: 'var(--text-3)' } },
      h('div', { text: why }),
      ...extra.map((t) => h('div', { 'data-think-extra': '', style: { marginTop: '2px' }, text: t })),
      h('div', { style: { fontFamily: 'var(--font-mono)', fontSize: '11.5px', marginTop: '2px' }, text: T('Envoyé : {sent} · champs reçus : {got}', { sent: info.tag && info.tag !== 'off' && info.tag !== null ? `${sent}, <|think|>` : sent, got }) }));
  }
  const testBtn = () => h('button', { class: 'btn', type: 'button', 'data-test': 'chat-ai', onclick: (e) => test(e.currentTarget) }, ico('bolt'), T('Tester'));
  const openBtn = () => h('button', { class: 'btn ghost', type: 'button', onclick: () => onOpen?.() }, ico('sparkles', 'ic-s'), T('Ouvrir l\'assistant'));

  function draw() {
    const provider = st.providers.find((p) => p.id === st.provider)?.name || st.provider;
    const line = h('p', { class: 'render-line' }, h('span', { class: `badge ${st.chatReady ? 'ok' : st.chatEnabled ? 'err' : ''}`, text: st.chatReady ? T('prêt') : st.chatEnabled ? T('incomplet') : T('désactivé') }), ' ',
      h('span', { text: T('Fournisseur : {provider} (réglé dans « Prédiction de code » au-dessus).', { provider: T(provider) }) }));
    if (st.source === 'env') {
      box.replaceChildren(line, h('p', { class: 'empty', style: { padding: 0 }, text: T('Réglé par les variables CODE_AI_… du conteneur (CODE_AI_CHAT, CODE_AI_CHAT_MODEL).') }), h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, testBtn(), openBtn()), result);
      return;
    }
    onSwitch.checked = st.chatEnabled;
    modelIn.value = st.chatModel || '';
    fbIn.value = st.chatFallbackModel || '';
    webIn.value = st.webUrl || '';
    webOn.checked = !st.webOff;
    thinkOn.checked = st.chatThink !== false;
    tavIn.value = '';
    tavIn.placeholder = st.hasWebKey ? T('Clé enregistrée (laisse vide pour la garder)') : T('Facultatif : tvly-…');
    const clearTav = h('button', { class: 'btn ghost small', type: 'button', hidden: !st.hasWebKey, onclick: async () => {
      try { st = await api('PUT', '/api/v1/code-ai', { body: { clearWebKey: true } }); draw(); toast(T('Clé effacée')); } catch (ex) { toast(T(ex.message), { err: true }); }
    } }, T('Effacer la clé'));
    engineSel.value = st.webEngine || 'builtin';
    keeIn.value = '';
    keeIn.placeholder = st.hasKeenableKey ? T('Clé enregistrée (laisse vide pour la garder)') : T('Facultatif');
    const clearKee = h('button', { class: 'btn ghost small', type: 'button', hidden: !st.hasKeenableKey, 'data-clear-keenable': '', onclick: async () => {
      try { st = await api('PUT', '/api/v1/code-ai', { body: { clearKeenableKey: true } }); draw(); toast(T('Clé effacée')); } catch (ex) { toast(T(ex.message), { err: true }); }
    } }, T('Effacer la clé'));
    modelIn.placeholder = st.model ? T('Vide : le même que la prédiction ({model})', { model: st.model }) : T('ex : llama3.1:8b');
    const save = h('button', { class: 'btn primary', type: 'submit' }, ico('check'), T('Enregistrer'));
    const loadModels = h('button', { class: 'btn ghost small', type: 'button', onclick: async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try {
        const r = await api('POST', '/api/v1/code-ai/models', { body: {} });
        modelList.replaceChildren(...r.models.map((m) => h('option', { value: m })));
        toast(r.models.length ? T('{n} modèles trouvés : choisis-en un dans la liste', { n: r.models.length }) : T('Aucun modèle trouvé'));
        modelIn.focus();
      } catch (ex) { toast(T(ex.message), { err: true }); } finally { b.disabled = false; }
    } }, ico('download', 'ic-s'), T('Charger les modèles'));
    // les réglages propres à chaque moteur
    const per = {
      builtin: h('div', { class: 'field', 'data-engine-box': 'builtin' }, h('label', { for: 'chat-web-key', text: T('Clé Tavily (facultatif)') }), passwordField(tavIn), clearTav,
        h('small', { class: 'hint', text: T('Sans clé, Tavily marche mais il est vite limité. Avec une clé gratuite (tavily.com, 1 000 recherches par mois, sans carte), plus de marge. Elle reste sur ton serveur.') })),
      keenable: h('div', { class: 'field', 'data-engine-box': 'keenable' }, h('label', { for: 'chat-keenable-key', text: T('Clé Keenable (facultatif)') }), passwordField(keeIn), clearKee,
        h('small', { class: 'hint', text: T('Marche sans clé : 1 000 demandes par heure. Avec une clé gratuite (keenable.ai, sans carte) : 100 000 par mois. Tes recherches sont envoyées à Keenable ; la clé reste sur ton serveur.') })),
      searxng: h('div', { class: 'field', 'data-engine-box': 'searxng' }, h('label', { for: 'chat-web-url', text: T('Adresse de ton SearXNG') }), webIn,
        h('small', { class: 'hint', text: T('Dans son settings.yml, ajoute « json » à search.formats.') })),
    };
    const showEngine = () => { for (const [k, el] of Object.entries(per)) el.hidden = k !== engineSel.value; };
    engineSel.onchange = () => { showEngine(); webResult.replaceChildren(); };
    showEngine();
    const f = h('form', { class: 'code-ai-form' },
      line,
      h('label', { class: 'remember-row', for: 'chat-on' }, onSwitch, h('span', { text: T('Activer le chatbot et l\'assistant de code') })),
      h('div', { class: 'field' }, h('label', { for: 'chat-model', text: T('Modèle du chatbot') }), modelIn, modelList, loadModels),
      h('div', { class: 'field' }, h('label', { for: 'chat-fallback', text: T('Modèle de secours (si le premier est surchargé ou en panne)') }), fbIn),
      h('label', { class: 'remember-row', for: 'chat-think-on' }, thinkOn, h('span', { text: T('Mode réflexion (think) pour les modèles qui savent réfléchir avant de répondre') })),
      h('small', { class: 'hint', text: T('Gemma 4, Qwen 3, DeepSeek R1… : la réflexion s\'affiche en direct dans le chat. Plus lent, mais réponses plus justes. Sans effet sur les autres modèles.') }),
      h('label', { class: 'remember-row', for: 'chat-web-on' }, webOn, h('span', { text: T('Bouton « Web » dans le chat (recherche sur internet)') })),
      h('div', { class: 'field' }, h('label', { for: 'chat-web-engine', text: T('Moteur de recherche') }), engineSel),
      ...Object.values(per),
      h('div', { class: 'field' }, h('button', { class: 'btn ghost small', type: 'button', 'data-test': 'web', onclick: (e) => testWeb(e.currentTarget) }, ico('globe', 'ic-s'), T('Tester la recherche')), webResult),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, save, testBtn(), openBtn()),
      result);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const engine = engineSel.value;
      if (engine === 'searxng' && !webIn.value.trim()) { toast(T('Écris d\'abord l\'adresse de ton SearXNG'), { err: true }); webIn.focus(); return; }
      save.disabled = true;
      try {
        st = await api('PUT', '/api/v1/code-ai', { body: { chatEnabled: onSwitch.checked, chatModel: modelIn.value.trim(), chatFallbackModel: fbIn.value.trim(), chatThink: thinkOn.checked, webEngine: engine, webUrl: engine === 'searxng' ? webIn.value.trim() : '', webOff: !webOn.checked, ...(keeIn.value.trim() ? { keenableKey: keeIn.value.trim() } : {}), ...(tavIn.value.trim() ? { webKey: tavIn.value.trim() } : {}) } });
        draw();
        toast(st.chatEnabled && !st.chatReady ? T('Enregistré : choisis d\'abord un fournisseur et un modèle dans « Prédiction de code »') : T('Réglage enregistré'));
      } catch (ex) { toast(T(ex.message), { err: true }); } finally { save.disabled = false; }
    });
    box.replaceChildren(f);
  }
  api('GET', '/api/v1/code-ai').then((s) => { st = s; draw(); }).catch((e) => box.replaceChildren(h('p', { class: 'empty', text: T(e.message) })));
  return box;
}
