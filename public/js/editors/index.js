// Ouvre un fichier dans le bon éditeur. Les fichiers texte (document, tableur, code, txt) s'enregistrent seuls.
import { T } from '../i18n.js';
import { h, ico, isMobile, LS } from '../ui.js';
import { files } from '../api.js';
import { AutoSaver, conflictBanner, TEXT_KINDS } from './common.js';

// mount : élément qui reçoit l'éditeur. setState(texte, classe) : indicateur « Enregistré ».
// opts : { prompt, onCopy, size } — prompt ouvre une petite fenêtre (lien), onCopy crée une copie modifiable.
export async function openFileView(mount, { path, kind, size, setState, prompt, onCopy, data }) {
  mount.replaceChildren(h('div', { class: 'editor-loading' }, h('span', { class: 'spinner' }), T('Ouverture…')));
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
    if (kind === 'sheet') {
      const { sheetEditor } = await import('./sheet.js');
      editor = sheetEditor(host, { path, content, onChange });
    } else if (kind === 'document' && mode !== 'code') {
      const { docEditor, hasActiveContent } = await import('./doc.js');
      if (mode == null && hasActiveContent(content)) { mode = 'code'; return build(); }
      editor = docEditor(host, { path, content, onChange, prompt });
    } else {
      const { codeEditor } = await import('./code.js');
      editor = await codeEditor(host, { path, content, onChange, wrap: kind === 'text' || kind === 'document', onSave: () => saver.save() });
    }
    if (!isMobile()) editor.focus?.();
  }

  const bar = [];
  if (kind === 'document') {
    const label = () => (mode === 'code' ? T('Mise en page') : T('Code HTML'));
    const btn = h('button', { class: 'btn ghost small mode-switch', type: 'button', title: T('Changer de mode'), onclick: async () => {
      await saver.flush();
      mode = mode === 'code' ? 'doc' : 'code';
      LS.set(`abm-docmode:${path}`, mode);
      btn.lastChild.textContent = label();
      await build();
    } }, ico(mode === 'code' ? 'pen' : 'code', 'ic-s'), h('span', { text: label() }));
    bar.push(btn);
  }
  mount.replaceChildren(host);
  await build();
  return {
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
