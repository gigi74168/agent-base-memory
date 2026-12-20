// Assistant de premier lancement : bonjour et langue → thème → structure de la mémoire →
// compte + double authentification → accès à distance (Cloudflare, facultatif) → visite guidée.
// Les morceaux « langue », « structure » et « accès à distance » servent aussi dans les Réglages.
import { T, LANG, LANGS, setLang } from './i18n.js';
import { api } from './api.js';
import { $, h, ico, toast, passwordField } from './ui.js';
import { otpField } from './otp.js';
import { passwordStrength } from './fx.js';

const KEY = 'abm-onboarding';
const load = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (v) => { try { sessionStorage.setItem(KEY, JSON.stringify({ ...load(), ...v })); } catch { /* rien */ } };
const clear = () => { try { sessionStorage.removeItem(KEY); } catch { /* rien */ } };
export const onboardingPending = () => load().phase === 'remote';
const today = () => new Date().toLocaleDateString('sv');

// ---------- modèles de structure (les mêmes que côté serveur, src/templates.js) ----------
export const TEMPLATES = [
  { id: 'agent', name: () => T('Mémoire pour agents'), desc: () => T('Pensée pour les agents IA : l\'essentiel sur toi, un fichier par sujet, un par projet, un journal, une boîte de réception à valider et des archives.'),
    tree: ['memory/', '  core.md', '  facts/', '    preferences.md', '    materiel.md', '    infra.md', '  projects/', '  journal/', '    {date}.md', '  inbox/', '  archive/', 'agents/', '  Règles.md'] },
  { id: 'para', name: () => 'PARA', desc: () => T('Projets, domaines, ressources et archives : la méthode PARA, simple à tenir.'),
    tree: ['Projects/', 'Areas/', 'Resources/', 'Archives/', 'agents/', '  Règles.md'] },
  { id: 'zettel', name: () => 'Zettelkasten', desc: () => T('Une idée par note, reliée aux autres. Idéal pour apprendre et écrire.'),
    tree: ['inbox/', 'notes/', 'sources/', 'Index.md', 'agents/', '  Règles.md'] },
  { id: 'simple', name: () => T('Simple'), desc: () => T('Trois dossiers : tes notes, ton journal et celui des agents.'),
    tree: ['notes/', 'journal/', 'agents/', '  Règles.md'] },
  { id: 'empty', name: () => T('Vide'), desc: () => T('Aucun dossier : tu ranges tout toi-même.'), tree: [] },
];
const treeText = (tpl) => tpl.tree.join('\n').replace('{date}', today()) || T('(rien)');

export function langPicker() {
  return h('div', { class: 'lang-picker', role: 'radiogroup', 'aria-label': T('Langue') }, LANGS.map((l) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(l.id === LANG), class: `lang-chip${l.id === LANG ? ' on' : ''}`, lang: l.id, 'data-lang': l.id,
    onclick: () => { if (l.id !== LANG) setLang(l.id); },
  }, l.name)));
}

// Liste de modèles à choisir ; renvoie { el, value() }.
export function templatePicker(initial = 'agent') {
  let current = initial;
  const preview = h('pre', { class: 'tree-preview', 'aria-live': 'polite' });
  const cards = TEMPLATES.map((tpl) => h('button', {
    type: 'button', role: 'radio', class: 'tpl-card', 'data-template': tpl.id,
    onclick: () => select(tpl.id),
  }, h('b', { text: tpl.name() }), tpl.id === 'agent' ? h('span', { class: 'badge', text: T('conseillé') }) : null, h('small', { text: tpl.desc() })));
  const select = (id) => {
    current = id;
    cards.forEach((c) => { const on = c.dataset.template === id; c.classList.toggle('on', on); c.setAttribute('aria-checked', String(on)); });
    preview.textContent = treeText(TEMPLATES.find((t) => t.id === id));
  };
  select(initial);
  const el = h('div', { class: 'tpl-picker' }, h('div', { class: 'tpl-list', role: 'radiogroup', 'aria-label': T('Structure de la mémoire') }, cards), preview);
  return { el, value: () => current };
}

export async function applyTemplate(id) {
  if (id === 'empty') return null;
  const r = await api('POST', `/api/v1/templates/${encodeURIComponent(id)}/apply`, { body: { lang: LANG, today: today() } });
  toast(r.files.length || r.folders.length ? T('Structure créée : {n} notes ajoutées', { n: r.files.length }) : T('Rien à ajouter : tout existe déjà'));
  return r;
}

// Réglage du tunnel Cloudflare (jeton enregistré côté serveur, jamais réaffiché).
export function remotePanel() {
  const box = h('div', { class: 'remote-panel' }, h('p', { class: 'empty', text: T('Chargement…') }));
  const stateLine = (st) => {
    const map = {
      connected: [T('Connecté à Cloudflare'), 'ok'], starting: [T('Connexion à Cloudflare…'), ''], error: [st.error ? T(st.error) : T('Erreur'), 'err'],
      missing: [T('cloudflared est introuvable sur cette machine.'), 'err'], external: [T('Réglé par la variable TUNNEL_TOKEN du conteneur'), 'ok'], off: [T('Pas de tunnel'), ''],
    };
    const [text, cls] = map[st.state] || [st.state, ''];
    return h('div', { class: `tunnel-state ${cls}`, role: 'status' }, h('span', { class: 'dot' }), text);
  };
  let poll = null;
  const draw = async () => {
    let st;
    try { st = await api('GET', '/api/v1/tunnel'); } catch (e) { box.replaceChildren(h('div', { class: 'msg err', text: T(e.message) })); return; }
    clearTimeout(poll);
    if (st.state === 'starting') poll = setTimeout(draw, 1500);
    if (st.source === 'env') {
      box.replaceChildren(stateLine(st), h('p', { class: 'empty', text: T('Le tunnel est lancé par ton fichier compose : rien à faire ici.') }));
      return;
    }
    const err = h('div', { class: 'msg err hidden', role: 'alert' });
    const input = h('input', { class: 'input mono', id: 'tunnel-token', type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'eyJhIjoi…' });
    const btn = h('button', { class: 'btn primary', type: 'submit' }, ico('cloud'), st.configured ? T('Remplacer le jeton') : T('Enregistrer'));
    const form = h('form', { class: 'tunnel-form' }, err,
      h('div', { class: 'field' }, h('label', { for: 'tunnel-token', text: T('Jeton du tunnel Cloudflare') }), input), btn);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try { await api('PUT', '/api/v1/tunnel', { body: { token: input.value } }); input.value = ''; toast(T('Jeton enregistré')); draw(); } catch (ex) { err.textContent = T(ex.message); err.classList.remove('hidden'); } finally { btn.disabled = false; }
    });
    box.replaceChildren(...[
      st.configured ? stateLine(st) : null,
      !st.available ? h('div', { class: 'msg', text: T('cloudflared n\'est pas installé ici. Il est inclus dans l\'image Docker : ce réglage marche une fois l\'appli lancée dans Docker.') }) : null,
      h('ol', { class: 'howto' },
        h('li', { text: T('Sur le site de Cloudflare : Zero Trust → Réseaux → Tunnels → Créer un tunnel (type cloudflared).') }),
        h('li', { text: T('Copie le jeton : la longue suite de caractères après --token. Tu peux aussi coller la commande entière.') }),
        h('li', { text: T('Dans « Nom d\'hôte public », fais pointer ton domaine vers http://localhost:3000.') })),
      form,
      st.configured ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => { await api('DELETE', '/api/v1/tunnel'); toast(T('Tunnel arrêté')); draw(); } }, ico('cross'), T('Arrêter le tunnel')) : null,
    ].filter(Boolean));
  };
  draw();
  return box;
}

// ---------- l'assistant ----------
export function renderOnboarding(ctx) {
  const { themeGrid, startApp } = ctx;
  const saved = load();
  const steps = ['welcome', 'theme', 'structure', 'account', 'twofa', 'remote'];
  let step = steps.includes(saved.step) && ['welcome', 'theme', 'structure'].includes(saved.step) ? saved.step : 'welcome';
  let template = saved.template || 'agent';
  let setup = null;

  const frame = (name, title, sub, body, actions) => {
    const i = steps.indexOf(name);
    const card = h('form', { class: 'auth-card wizard', autocomplete: 'on', 'data-step': name },
      h('div', { class: 'steps', 'aria-label': T('Étape {n} sur {total}', { n: i + 1, total: steps.length }) }, steps.map((_, j) => h('span', { class: j <= i ? 'on' : '' }))),
      h('h1', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null, body,
      h('div', { class: 'wizard-actions' }, actions));
    $('#root').replaceChildren(h('div', { class: 'auth-screen' }, card));
    card.querySelector('h1')?.focus?.();
    return card;
  };
  const back = (to) => h('button', { class: 'btn ghost', type: 'button', onclick: () => show(to) }, ico('chevron-left'), T('Retour'));
  const next = (label = T('Continuer')) => h('button', { class: 'btn primary', type: 'submit' }, label, ico('chevron-right'));
  const errBox = () => h('div', { class: 'msg err hidden', role: 'alert' });
  const showErr = (box, e) => { box.textContent = T(e?.message || String(e)); box.classList.remove('hidden'); };

  const show = (name) => {
    step = name;
    if (['welcome', 'theme', 'structure'].includes(name)) save({ step: name, template });
    ({ welcome, theme, structure, account, twofa, remote })[name]();
  };

  function welcome() {
    const feat = (icon, title, text) => h('li', {}, ico(icon), h('div', {}, h('b', { text: title }), h('span', { text })));
    const card = frame('welcome', T('Bienvenue dans Agent Base Memory'), T('Ta mémoire à toi, partagée avec tes agents IA. Voici ce qu\'elle sait faire :'),
      h('div', {},
        h('ul', { class: 'features' },
          feat('books', T('Notes en Markdown'), T('De simples fichiers .md dans ton dossier, reliés par des [[liens]].')),
          feat('compass', T('Graphe'), T('La carte de tes idées et de leurs liens.')),
          feat('sparkles', T('Agents IA'), T('Claude, ChatGPT… lisent et écrivent par MCP ou API, chacun avec son jeton.')),
          feat('lightbulb', T('Assistant qui réfléchit'), T('Tu vois sa réflexion, et il enchaîne seul plusieurs recherches web.')),
          feat('palette', T('À ton goût'), T('Thèmes, couleur, taille du texte, animations : tout se règle.')),
          feat('pen', T('Éditeurs intégrés'), T('Documents, tableurs, présentations et code, sans quitter l\'appli.')),
          feat('lock', T('Sécurisée'), T('Mot de passe + code à 6 chiffres, et tout reste sur ton serveur.')),
          feat('cloud', T('Partout'), T('Ordinateur, iPhone, Android, et depuis Internet avec Cloudflare.'))),
        h('div', { class: 'field' }, h('label', { text: T('Langue') }), langPicker())),
      [h('span'), next(T('Commencer'))]);
    card.addEventListener('submit', (e) => { e.preventDefault(); show('theme'); });
  }

  function theme() {
    const card = frame('theme', T('Choisis ton thème'), T('Tu pourras en changer à tout moment dans les Réglages.'),
      themeGrid(), [back('welcome'), next()]);
    card.addEventListener('submit', (e) => { e.preventDefault(); show('structure'); });
  }

  function structure() {
    const picker = templatePicker(template);
    const card = frame('structure', T('Comment ranger ta mémoire ?'), T('Choisis une structure de départ. Les agents IA la suivront grâce à la note agents/Règles.md.'),
      h('div', {},
        ctx.notes > 0 ? h('div', { class: 'msg', text: T('Ton dossier contient déjà {n} notes : elles sont gardées, la structure ajoute seulement ce qui manque.', { n: ctx.notes }) }) : null,
        picker.el),
      [back('theme'), next()]);
    card.addEventListener('submit', (e) => { e.preventDefault(); template = picker.value(); save({ template }); show('account'); });
  }

  function account() {
    const err = errBox();
    const tokenIn = h('input', { class: 'input', id: 'setup-token', name: 'setup-token', required: true, autocomplete: 'off', placeholder: T('Affiché dans les logs du conteneur') });
    const userIn = h('input', { class: 'input', id: 'username', name: 'username', required: true, autocomplete: 'username', autocapitalize: 'none' });
    const passIn = h('input', { class: 'input', id: 'password', name: 'password', type: 'password', required: true, minlength: '10', autocomplete: 'new-password' });
    const pass2 = h('input', { class: 'input', id: 'password2', name: 'password2', type: 'password', required: true, autocomplete: 'new-password' });
    const btn = next();
    const card = frame('account', T('Crée ton compte'), T('Il y en a un seul : le tien. Le code d\'installation est affiché dans les logs du conteneur.'),
      h('div', {}, err,
        h('div', { class: 'field' }, h('label', { for: 'setup-token', text: T('Code d\'installation') }), tokenIn),
        h('div', { class: 'field' }, h('label', { for: 'username', text: T('Identifiant') }), userIn),
        h('div', { class: 'field' }, h('label', { for: 'password', text: T('Mot de passe (10 caractères min.)') }), passwordField(passIn), passwordStrength(passIn, { min: 10 })),
        h('div', { class: 'field' }, h('label', { for: 'password2', text: T('Confirme le mot de passe') }), passwordField(pass2))),
      [back('structure'), btn]);
    tokenIn.focus();
    card.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (passIn.value !== pass2.value) return showErr(err, T('Les deux mots de passe ne sont pas pareils.'));
      btn.disabled = true;
      try {
        setup = await api('POST', '/api/auth/setup', { body: { setupToken: tokenIn.value.trim(), username: userIn.value.trim(), password: passIn.value } });
        show('twofa');
      } catch (ex) { showErr(err, ex); } finally { btn.disabled = false; }
    });
  }

  function twofa() {
    const err = errBox();
    const codeBox = otpField({ id: 'code', name: 'code', required: true });
    const code = codeBox.input;
    const qr = h('div', { class: 'qr' });
    qr.innerHTML = window.DOMPurify.sanitize(setup.qrSvg, { USE_PROFILES: { svg: true } });
    const btn = next(T('Activer et entrer'));
    const card = frame('twofa', T('Double authentification'), T('Scanne ce QR code avec ton appli de codes (Google Authenticator, 2FAS, Aegis, Bitwarden…), puis tape le code à 6 chiffres.'),
      h('div', {}, qr,
        h('a', { href: setup.otpauth, class: 'btn ghost only-mobile', style: { width: '100%', marginBottom: '8px' } }, T('Ouvrir dans l\'appli de codes')),
        h('div', { class: 'secret', title: T('Clé à saisir à la main si le QR ne marche pas'), text: setup.secret }),
        h('div', { style: { height: '14px' } }), err,
        h('div', { class: 'field' }, h('label', { for: 'code', text: T('Code à 6 chiffres') }), codeBox)),
      [h('span'), btn]);
    code.focus();
    code.addEventListener('input', () => { if (/^\d{6}$/.test(code.value)) card.requestSubmit(); });
    card.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        await codeBox.verify(api('POST', '/api/auth/setup/confirm', { body: { code: code.value.trim() } }));
        save({ phase: 'remote', step: null });
        try { await applyTemplate(template); } catch (ex) { toast(T(ex.message), { err: true }); }
        show('remote');
      } catch (ex) { showErr(err, ex); code.focus(); btn.disabled = false; }
    });
  }

  function remote() {
    const done = h('button', { class: 'btn primary', type: 'button', onclick: () => finish() }, T('Terminer'), ico('check'));
    frame('remote', T('Accès depuis Internet'), T('Facultatif : relie l\'appli à ton domaine avec un tunnel Cloudflare, sans ouvrir de port sur ta box.'),
      remotePanel(), [h('button', { class: 'btn ghost', type: 'button', onclick: () => finish() }, T('Passer')), done]);
  }

  async function finish() {
    clear();
    toast(T('Compte prêt 🎉'));
    await startApp();
    ctx.startTour?.();
  }

  // compte déjà créé (rechargement pendant la dernière étape) : on reprend là
  show(ctx.resumeRemote ? 'remote' : step);
}
