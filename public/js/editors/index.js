// Ouvre un fichier dans le bon éditeur. Les fichiers texte (document, tableur, code, txt) s'enregistrent seuls.
import { T } from '../i18n.js';
import { h, ico, isMobile, LS } from '../ui.js';
import { files, enc } from '../api.js';
import { AutoSaver, conflictBanner, TEXT_KINDS } from './common.js';

// mount : élément qui reçoit l'éditeur. setState(texte, classe) : indicateur « Enregistré ».
// opts : { prompt, onCopy, size } — prompt ouvre une petite fenêtre (lien), onCopy crée une copie modifiable.
export async function openFileView(mount, { path, kind, size, setState, prompt, onCopy, data, onAssistant }) {
  mount.replaceChildren(h('div', { class: 'editor-loading' }, h('span', { class: 'spinner' }), T('Ouverture…')));
  if (kind === 'model') {
    const { modelView } = await import('./model.js');
    const v = await modelView(mount, { path, size });
    return { saver: null, toolbar: v.toolbar, destroy() { v.destroy(); }, refresh() {} };
  }
  if (kind === 'pdf') {
    const { pdfView } = await import('./pdf.js');
    return pdfView(mount, { path, size, setState });
  }
  if (kind === 'docx') {
    const { docxView } = await import('./docx.js');
    return docxView(mount, { path, size, setState, prompt });
  }
  if (!TEXT_KINDS.has(kind)) {
    const { officeView } = await import('./office.js');
    await officeView(mount, { path, kind, size, onCopy });
    return { saver: null, destroy() {}, refresh() {} };
  }
  data ||= await files.get(path);
  let editor = null;
  let mode = kind === 'document' ? LS.get(`abm-docmode:${path}`, null) : null;
  const host = h('div', { class: 'file-editor' });
  const saver = new AutoSaver({
    path, content: data.content, version: data.version,
    store: { save: (content, version) => files.put(path, content, version), load: () => files.get(path) },
    onState: setState,
    onConflict: (fresh) => {
      if (mount.querySelector('.conflict')) return;
      mount.prepend(conflictBanner(T('Quelqu\'un (un agent ?) a modifié ce fichier pendant que tu travaillais.'), {
        onTheirs: () => { saver.content = fresh.content; saver.version = fresh.version; saver.dirty = false; editor?.setContent(fresh.content); setState(T('À jour'), ''); },
        onMine: () => { saver.version = fresh.version; saver.dirty = true; saver.save({ force: true }); },
      }));
    },
  });
  const onChange = (text) => saver.change(text);

  async function build() {
    editor?.destroy?.();
    host.replaceChildren();
    const content = saver.content;
    if (kind === 'board') {
      const { boardEditor } = await import('./board.js');
      editor = boardEditor(host, { path, content, onChange });
    } else if (kind === 'sheet') {
      const { sheetEditor } = await import('./sheet.js');
      editor = sheetEditor(host, { path, content, onChange });
    } else if (kind === 'document' && mode == null) {
      // une vraie page web (scripts, styles…) s'ouvre en aperçu ; un document simple en mise en page
      const { hasActiveContent } = await import('./doc.js');
      mode = hasActiveContent(content) ? 'web' : 'doc';
      syncModes();
      return build();
    } else if (kind === 'document' && mode === 'web') {
      editor = webPreview(host, path, () => saver.version);
    } else if (kind === 'document' && mode !== 'code') {
      const { docEditor } = await import('./doc.js');
      editor = docEditor(host, { path, content, onChange, prompt });
    } else {
      const { codeEditor } = await import('./code.js');
      editor = await codeEditor(host, { path, content, onChange, wrap: kind === 'text' || kind === 'document', ai: kind !== 'text', onSave: () => saver.save() });
    }
    if (!isMobile()) editor.focus?.();
  }

  const bar = [];
  const modeBtns = {};
  let openTab = null;
  let syncModes = function () {
    for (const [m, b] of Object.entries(modeBtns)) { b.classList.toggle('on', m === mode); b.setAttribute('aria-pressed', String(m === mode)); }
    if (openTab) openTab.hidden = mode !== 'web';
  }
  if (kind === 'document') {
    const group = h('div', { class: 'mode-group', role: 'group', 'aria-label': T('Changer de mode') });
    for (const [m, icon, label] of [['web', 'eye', T('Aperçu')], ['doc', 'pen', T('Mise en page')], ['code', 'code', T('Code HTML')]]) {
      modeBtns[m] = h('button', { class: 'btn ghost small mode-switch', type: 'button', 'data-mode': m, title: label, 'aria-label': label, onclick: async () => {
        if (mode === m) return;
        await saver.flush();
        mode = m;
        LS.set(`abm-docmode:${path}`, mode);
        syncModes();
        await build();
      } }, ico(icon, 'ic-s'), h('span', { text: label }));
      group.append(modeBtns[m]);
    }
    openTab = h('a', { class: 'btn ghost small', href: `/view/${enc(path)}`, target: '_blank', rel: 'noopener', title: T('Ouvrir la page dans un nouvel onglet'), 'aria-label': T('Ouvrir la page dans un nouvel onglet') }, ico('external-link', 'ic-s'), h('span', { text: T('Onglet') }));
    bar.push(group, openTab);
    syncModes();
  }
  // Assistant de code : dans l'éditeur de code (code, texte, page web en mode « Code HTML »)
  let aiBtn = null;
  const codeTarget = () => (editor?.apply ? {
    path,
    language: path.split('.').pop().toLowerCase(),
    getContent: () => editor.content,
    getSelection: () => editor.selection(),
    apply: (text, range) => editor.apply(text, range),
  } : null);
  if (onAssistant && ['code', 'text', 'document'].includes(kind)) {
    aiBtn = h('button', { class: 'btn ghost small ai-open-btn', type: 'button', title: T('Assistant de code (Ctrl+J)'), 'aria-label': T('Assistant de code'), onclick: () => { const t = codeTarget(); if (t) onAssistant(t); } },
      ico('sparkles', 'ic-s'), h('span', { text: T('Assistant') }));
    bar.push(aiBtn);
  }
  const syncAi = () => { if (aiBtn) aiBtn.hidden = kind === 'document' && mode !== 'code'; };
  const _sync = syncModes;
  syncModes = () => { _sync(); syncAi(); };
  syncAi();
  mount.replaceChildren(host);
  await build();
  return {
    get assistantTarget() { return codeTarget(); },
    saver,
    toolbar: bar,
    get editor() { return editor; },
    async refresh() {
      // un agent a écrit : on recharge seulement si rien n'est en cours chez toi
      if (saver.dirty || saver.saving) return;
      const fresh = await files.get(path).catch(() => null);
      if (!fresh || fresh.version === saver.version) return;
      if (host.contains(document.activeElement)) {
        saver.onConflict(fresh);
        return;
      }
      saver.content = fresh.content; saver.version = fresh.version;
      editor?.setContent(fresh.content);
    },
    async destroy() { await saver.flush().catch(() => {}); editor?.destroy?.(); },
  };
}

// Aperçu en direct d'une page .html : elle tourne isolée (bac à sable, origine à part),
// sans accès à tes notes ni à ta session. Les scripts et polices https marchent.
export function webPreview(host, path, version = () => '') {
  const frame = h('iframe', {
    class: 'web-preview', title: T('Aperçu de la page'),
    sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-forms allow-pointer-lock',
    referrerpolicy: 'no-referrer', loading: 'lazy',
  });
  const load = () => { frame.src = `/view/${enc(path)}?v=${encodeURIComponent(version() || Date.now())}`; };
  load();
  host.append(h('div', { class: 'web-preview-wrap' }, frame));
  return { setContent: load, destroy() { frame.remove(); }, focus() {} };
}
