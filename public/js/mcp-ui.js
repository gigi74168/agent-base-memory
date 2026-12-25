// v0.20 : Réglages › IA › Outils MCP : brancher des serveurs MCP dont les outils sont donnés à l'IA du chat
// (Home Assistant, GitHub, un autre service…). Pour le compte du propriétaire seulement ; les jetons restent sur le serveur.
import { T } from './i18n.js';
import { h, ico, toast } from './ui.js';
import { api } from './api.js';

export function mcpServersPanel() {
  const box = h('div', { class: 'mcp-servers', 'data-mcp-servers': '' }, h('p', { class: 'muted', text: T('Chargement…') }));
  let servers = [];
  const draw = () => {
    const rows = servers.map((sv, i) => {
      const name = h('input', { class: 'input', value: sv.name || '', placeholder: T('Nom'), 'aria-label': T('Nom du serveur MCP'), maxlength: 40 });
      const url = h('input', { class: 'input mono', value: sv.url || '', placeholder: 'https://…/mcp', 'aria-label': T('Adresse du serveur MCP'), autocapitalize: 'off', spellcheck: 'false' });
      const key = h('input', { class: 'input', type: 'password', autocomplete: 'off', placeholder: sv.hasKey ? T('Jeton enregistré (laisser vide pour le garder)') : T('Jeton (facultatif)'), 'aria-label': T('Jeton du serveur MCP') });
      const on = h('input', { type: 'checkbox', checked: sv.on !== false, 'aria-label': T('Actif') });
      const out = h('small', { class: 'muted', 'aria-live': 'polite' });
      const test = h('button', { class: 'btn small', type: 'button', disabled: !sv.id, onclick: async () => {
        out.textContent = T('Test en cours…');
        try { const r = await api('POST', `/api/v1/code-ai/mcp/${encodeURIComponent(sv.id)}/test`); out.textContent = T('{n} outils en {ms} ms', { n: r.tools.length, ms: r.ms }); } catch (e) { out.textContent = T(e.message); }
      } }, T('Tester'));
      const del = h('button', { class: 'icon-btn small', type: 'button', title: T('Retirer'), 'aria-label': T('Retirer ce serveur'), onclick: () => { servers.splice(i, 1); draw(); } }, ico('trash', 'ic-s'));
      const read = () => ({ id: sv.id, name: name.value.trim(), url: url.value.trim(), on: on.checked, ...(key.value.trim() ? { key: key.value.trim() } : {}) });
      const row = h('div', { class: 'mcp-row', 'data-mcp-row': sv.id || 'new' }, h('label', { class: 'mcp-on' }, on), name, url, key, h('div', { class: 'mcp-tools' }, test, del, out));
      row.read = read;
      return row;
    });
    const list = h('div', { class: 'mcp-list' }, ...rows);
    box.replaceChildren(
      h('p', { class: 'muted', text: T('Les outils de ces serveurs sont proposés à l\'IA dans tes chats (ton compte seulement). Elle les utilise quand ta question en a besoin.') }),
      list,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', disabled: servers.length >= 8, onclick: () => { servers.push({ name: '', url: '', on: true }); draw(); } }, ico('plus', 'ic-s'), T('Ajouter un serveur')),
        h('button', { class: 'btn primary', type: 'button', 'data-mcp-save': '', onclick: async () => {
          try { servers = (await api('PUT', '/api/v1/code-ai/mcp', { body: { servers: rows.map((r) => r.read()) } })).servers; toast(T('Enregistré')); draw(); } catch (e) { toast(T(e.message), { err: true }); }
        } }, T('Enregistrer'))));
  };
  api('GET', '/api/v1/code-ai/mcp').then((r) => { servers = r.servers || []; draw(); }).catch((e) => box.replaceChildren(h('p', { class: 'muted', text: T(e.message) })));
  return box;
}
