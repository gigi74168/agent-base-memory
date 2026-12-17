// Réglages › Paramètres supplémentaires › Plusieurs comptes (propriétaire seulement).
// Chaque personne invitée a sa propre base ; l'espace « Partagé » est commun à tous les comptes.
import { T } from './i18n.js';
import { api } from './api.js';
import { h, ico, toast } from './ui.js';

export function fmtSize(n) {
  if (n == null) return '';
  if (n >= 1024 ** 3) return T('{n} Go', { n: (n / 1024 ** 3).toLocaleString(undefined, { maximumFractionDigits: 1 }) });
  if (n >= 1024 ** 2) return T('{n} Mo', { n: Math.round(n / 1024 ** 2) });
  return T('{n} Ko', { n: Math.max(1, Math.round(n / 1024)) });
}
const gbOf = (bytes) => (bytes ? String(Math.round((bytes / 1024 ** 3) * 100) / 100) : '');
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function membersPanel({ modal }) {
  const list = h('div', { class: 'members-list', 'aria-live': 'polite' });
  const linkBox = h('div', {});
  const err = h('div', { class: 'msg err hidden', role: 'alert' });

  // Lien d'invitation : affiché une seule fois (il n'est pas gardé en clair sur le serveur).
  const showLink = (m) => {
    const url = `${location.origin}/invite#${m.invite}`;
    const copy = () => navigator.clipboard?.writeText(url).then(() => toast(T('Copié')));
    linkBox.replaceChildren(h('div', { class: 'secret-box invite-box' },
      h('b', { text: T('Lien d\'invitation pour {name}. Envoie-le-lui : il marche 7 jours et une seule fois.', { name: m.username }) }),
      h('code', { class: 'invite-link', text: url }),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('button', { class: 'btn primary', type: 'button', 'data-copy-invite': '', onclick: copy }, ico('copy'), T('Copier le lien')),
        navigator.share ? h('button', { class: 'btn', type: 'button', onclick: () => navigator.share({ title: T('Invitation'), url }).catch(() => {}) }, ico('external-link'), T('Envoyer…')) : null)));
  };

  // Limite d'espace de sa base, en Go (vide = sans limite)
  // m.shared : l'espace « Partagé » (sa limite compte pour tout le monde)
  const quotaModal = (m) => modal(m.shared ? T('Espace « Partagé »') : T('Espace de {name}', { name: m.username }), (close) => {
    const input = h('input', { class: 'input', id: 'quota-gb', inputmode: 'decimal', placeholder: T('Sans limite'), value: gbOf(m.quotaBytes) });
    const e2 = h('div', { class: 'msg err hidden', role: 'alert' });
    const save = async () => {
      try {
        await api('PUT', m.shared ? '/api/v1/shared-quota' : `/api/v1/members/${encodeURIComponent(m.id)}`, { body: { quotaGb: input.value.trim() } });
        close(); load(); toast(T('Réglage enregistré'));
      } catch (ex) { e2.textContent = T(ex.message); e2.classList.remove('hidden'); }
    };
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); save(); } });
    setTimeout(() => input.focus(), 30);
    return [
      h('p', { text: m.shared
        ? T('Utilisé : {used}. Au-delà de la limite, personne (toi compris) ne peut ajouter de notes ou de fichiers dans le Partagé ; ce qui existe reste là.', { used: fmtSize(m.usedBytes || 0) })
        : T('Utilisé : {used}. Au-delà de la limite, ses nouvelles notes et ses fichiers sont refusés ; ce qui existe reste là. L\'espace « Partagé » a sa propre limite.', { used: fmtSize(m.usedBytes || 0) }) }),
      e2,
      h('div', { class: 'field' }, h('label', { for: 'quota-gb', text: T('Limite en Go (vide : sans limite)') }), input),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')), h('button', { class: 'btn primary', 'data-save-quota': '', onclick: save }, T('Enregistrer'))),
    ];
  });

  const load = async () => {
    let members = [];
    let shared = { quotaBytes: null, usedBytes: 0 };
    try { ({ members, shared = shared } = await api('GET', '/api/v1/members')); } catch (e) { list.replaceChildren(h('p', { class: 'empty', text: T(e.message) })); return; }
    const quotaLabel = (m) => (m.quotaBytes ? T('{used} sur {max}', { used: fmtSize(m.usedBytes || 0), max: fmtSize(m.quotaBytes) }) : `${fmtSize(m.usedBytes || 0)} · ${T('sans limite')}`);
    // l'espace commun, avec sa propre limite
    const sharedRow = h('div', { class: 'token-row member-row shared-row', 'data-member-shared': '' },
      ico('users'),
      h('div', { class: 'meta' }, h('b', { text: T('Partagé') }), h('small', { text: T('Commun à tous les comptes') })),
      h('button', { class: 'btn small quota-btn', type: 'button', 'data-quota-shared': '', title: T('Changer la limite d\'espace'), onclick: () => quotaModal({ ...shared, shared: true }) }, quotaLabel(shared)));
    if (!members.length) {
      list.replaceChildren(sharedRow, h('p', { class: 'empty', style: { padding: 0 }, text: T('Personne d\'autre pour l\'instant. Invite quelqu\'un : il aura sa propre base, et vous partagerez l\'espace « Partagé ».') }));
      return;
    }
    list.replaceChildren(sharedRow, ...members.map((m) => h('div', { class: 'token-row member-row', 'data-member': m.username },
      ico('user'),
      h('div', { class: 'meta' }, h('b', { text: m.username }),
        h('small', { text: m.active
          ? `${T('compte actif')}${m.lastLoginAt ? ` · ${T('vu le {date}', { date: fmt(m.lastLoginAt) })}` : ''}`
          : T('invitation en attente (jusqu\'au {date})', { date: fmt(m.inviteExpires) }) })),
      h('button', { class: 'btn small quota-btn', type: 'button', 'data-quota': m.username, title: T('Changer la limite d\'espace'), onclick: () => quotaModal(m) },
        quotaLabel(m)),
      aiToggle(m),
      h('span', { class: `badge${m.active ? ' ok' : ''}`, text: m.active ? T('actif') : T('invité') }),
      h('button', { class: 'btn small', type: 'button', title: T('Nouveau lien : mot de passe et code à refaire, appareils déconnectés'), onclick: () => modal(T('Nouveau lien pour {name} ?', { name: m.username }), (close) => [
        h('p', { text: T('Son mot de passe et son code à 6 chiffres seront à refaire, et ses appareils et agents seront déconnectés. Ses notes ne bougent pas.') }),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
          h('button', { class: 'btn primary', onclick: async () => {
            try { const r = await api('POST', `/api/v1/members/${encodeURIComponent(m.id)}/reset`); close(); showLink(r); load(); } catch (e) { toast(T(e.message), { err: true }); }
          } }, T('Créer un nouveau lien'))),
      ]) }, T('Nouveau lien')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': T('Supprimer le compte de {name}', { name: m.username }), title: T('Supprimer le compte'), onclick: () => modal(T('Supprimer le compte de {name} ?', { name: m.username }), (close) => [
        h('p', { text: T('Ses appareils et ses agents n\'auront plus accès. Ses notes restent dans ton dossier de données (.agent-base-memory/users).') }),
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: close }, T('Annuler')),
          h('button', { class: 'btn primary', style: { background: 'var(--danger)' }, onclick: async () => {
            try { await api('DELETE', `/api/v1/members/${encodeURIComponent(m.id)}`); close(); linkBox.replaceChildren(); load(); toast(T('Compte supprimé')); } catch (e) { toast(T(e.message), { err: true }); }
          } }, T('Supprimer'))),
      ]) }, ico('trash')))));
  };

  // L'IA (chatbot, assistant de code, prédiction IA) : coupée par défaut, c'est le propriétaire qui la donne.
  // Tout le monde passe par le même fournisseur et la même clé ; la clé n'est jamais envoyée aux autres comptes.
  function aiToggle(m) {
    const box = h('input', { type: 'checkbox', 'data-member-ai': m.username, checked: m.ai === true, 'aria-label': T('Accès à l\'IA pour {name}', { name: m.username }) });
    box.addEventListener('change', async () => {
      box.disabled = true;
      try {
        await api('PUT', `/api/v1/members/${encodeURIComponent(m.id)}`, { body: { ai: box.checked } });
        m.ai = box.checked;
        toast(box.checked ? T('IA activée pour {name}', { name: m.username }) : T('IA coupée pour {name}', { name: m.username }));
      } catch (e) { box.checked = !box.checked; toast(T(e.message), { err: true }); } finally { box.disabled = false; }
    });
    return h('label', { class: 'member-ai', title: T('Donner l\'accès à l\'IA (chatbot, assistant de code, prédiction)') }, box, ico('sparkles', 'ic-s'), h('span', { text: T('IA') }));
  }

  const aiIn = h('input', { type: 'checkbox', id: 'member-ai-new' });
  const nameIn = h('input', { class: 'input', id: 'member-name', placeholder: T('Identifiant (ex : lea)'), 'aria-label': T('Identifiant de la personne'), maxlength: '64', autocapitalize: 'none', autocomplete: 'off' });
  const quotaIn = h('input', { class: 'input', id: 'member-quota', inputmode: 'decimal', placeholder: T('Go max (vide : sans limite)'), 'aria-label': T('Limite d\'espace en Go'), style: { maxWidth: '190px' } });
  const form = h('form', { class: 'member-form', style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' } },
    h('div', { style: { flex: '1 1 200px' } }, nameIn), quotaIn,
    h('label', { class: 'member-ai', for: 'member-ai-new' }, aiIn, ico('sparkles', 'ic-s'), h('span', { text: T('Accès à l\'IA') })),
    h('button', { class: 'btn primary', type: 'submit' }, ico('plus'), T('Inviter')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.classList.add('hidden');
    try {
      const m = await api('POST', '/api/v1/members', { body: { username: nameIn.value.trim(), quotaGb: quotaIn.value.trim(), ai: aiIn.checked } });
      nameIn.value = ''; quotaIn.value = ''; aiIn.checked = false;
      showLink(m);
      load();
    } catch (ex) { err.textContent = T(ex.message); err.classList.remove('hidden'); }
  });
  load();
  return h('div', { class: 'members-panel' },
    h('p', { class: 'empty', style: { padding: 0 }, text: T('Chaque personne a son compte (mot de passe + code à 6 chiffres), sa propre base et ses propres agents. L\'espace « Partagé » est commun : tout le monde y voit et modifie les mêmes documents.') }),
    err, form, linkBox, list);
}
