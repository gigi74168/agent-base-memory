// Langue des rares pages dessinées par le serveur (page de validation MCP).
// Choix : cookie abm-lang posé par l'appli, sinon langue du navigateur, sinon anglais.
export const LANGS = ['fr', 'en', 'es', 'it', 'ru'];

export function langOf(req) {
  const cookie = /(?:^|;\s*)abm-lang=([a-z]{2})/.exec(req.get?.('cookie') || '')?.[1];
  if (cookie && LANGS.includes(cookie)) return cookie;
  const accept = String(req.get?.('accept-language') || '')
    .split(',')
    .map((part) => {
      const [tag, q] = part.trim().split(';q=');
      return { id: tag.slice(0, 2).toLowerCase(), q: q ? Number(q) : 1 };
    })
    .filter((x) => LANGS.includes(x.id))
    .sort((a, b) => b.q - a.q);
  return accept[0]?.id || 'en';
}

const PAGES = {
  'Connexion impossible': { en: 'Unable to connect', es: 'No se puede conectar', it: 'Connessione impossibile', ru: 'Не удаётся подключиться' },
  "Retour à l'appli": { en: 'Back to the app', es: 'Volver a la app', it: "Torna all'app", ru: 'Вернуться в приложение' },
  "Ce client MCP n'est pas reconnu. Supprime le connecteur et ajoute-le à nouveau.": {
    en: "This MCP client isn't recognised. Remove the connector and add it again.",
    es: 'Este cliente MCP no se reconoce. Elimina el conector y vuelve a añadirlo.',
    it: 'Questo client MCP non è riconosciuto. Rimuovi il connettore e aggiungilo di nuovo.',
    ru: 'Этот MCP-клиент не распознан. Удали коннектор и добавь его снова.',
  },
  'Adresse de retour inconnue pour ce client.': { en: 'Unknown return address for this client.', es: 'Dirección de retorno desconocida para este cliente.', it: 'Indirizzo di ritorno sconosciuto per questo client.', ru: 'Неизвестный адрес возврата для этого клиента.' },
  "Crée d'abord ton compte dans l'appli.": { en: 'Create your account in the app first.', es: 'Primero crea tu cuenta en la app.', it: "Crea prima il tuo account nell'app.", ru: 'Сначала создай аккаунт в приложении.' },
  "Autoriser l'accès": { en: 'Allow access', es: 'Permitir el acceso', it: "Consenti l'accesso", ru: 'Разрешить доступ' },
  'Autoriser {name} ?': { en: 'Allow {name}?', es: '¿Permitir {name}?', it: 'Consentire {name}?', ru: 'Разрешить {name}?' },
  'Cet agent pourra utiliser ta mémoire par MCP. Il apparaîtra dans Réglages, Agents IA, où tu peux le couper à tout moment.': {
    en: 'This agent will be able to use your memory through MCP. It will appear in Settings, AI agents, where you can cut it off at any time.',
    es: 'Este agente podrá usar tu memoria por MCP. Aparecerá en Ajustes, Agentes de IA, donde puedes cortarlo en cualquier momento.',
    it: 'Questo agente potrà usare la tua memoria tramite MCP. Comparirà in Impostazioni, Agenti IA, dove puoi disattivarlo quando vuoi.',
    ru: 'Этот агент сможет пользоваться твоей памятью через MCP. Он появится в «Настройки → ИИ-агенты», где его можно отключить в любой момент.',
  },
  'Accès': { en: 'Access', es: 'Acceso', it: 'Accesso', ru: 'Доступ' },
  'Lire et écrire des notes': { en: 'Read and write notes', es: 'Leer y escribir notas', it: 'Leggere e scrivere note', ru: 'Читать и писать заметки' },
  'Lire seulement': { en: 'Read only', es: 'Solo leer', it: 'Solo lettura', ru: 'Только чтение' },
  'Retour vers': { en: 'Returns to', es: 'Vuelve a', it: 'Ritorno a', ru: 'Возврат на' },
  'Refuser': { en: 'Deny', es: 'Rechazar', it: 'Rifiuta', ru: 'Отклонить' },
  'Autoriser': { en: 'Allow', es: 'Permitir', it: 'Consenti', ru: 'Разрешить' },
  'Demande expirée. Relance la connexion depuis ton client MCP.': { en: 'Request expired. Start the connection again from your MCP client.', es: 'Solicitud caducada. Vuelve a conectar desde tu cliente MCP.', it: 'Richiesta scaduta. Rilancia la connessione dal tuo client MCP.', ru: 'Запрос истёк. Начни подключение заново из своего MCP-клиента.' },
  'Session expirée. Relance la connexion depuis ton client MCP.': { en: 'Session expired. Start the connection again from your MCP client.', es: 'Sesión caducada. Vuelve a conectar desde tu cliente MCP.', it: 'Sessione scaduta. Rilancia la connessione dal tuo client MCP.', ru: 'Сессия истекла. Начни подключение заново из своего MCP-клиента.' },
  'Requête refusée (protection CSRF).': { en: 'Request refused (CSRF protection).', es: 'Solicitud rechazada (protección CSRF).', it: 'Richiesta rifiutata (protezione CSRF).', ru: 'Запрос отклонён (защита от CSRF).' },
};

// Traduit un texte des pages serveur ; le français sert de clé et de secours.
export function tr(lang, fr, vars) {
  let s = (lang !== 'fr' && PAGES[fr]?.[lang]) || fr;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));
  return s;
}

export const PAGE_KEYS = Object.keys(PAGES);
