// Description OpenAPI 3.1 de l'API REST (servie sur /api/v1/openapi.json, lisible par ChatGPT Actions, Open WebUI…).
import { VERSION } from './version.js';
export function openapi(serverUrl) {
  const note = { $ref: '#/components/schemas/Note' };
  const pathParam = { name: 'path', in: 'path', required: true, description: 'Chemin de la note, ex : projets/homelab.md (les / sont gardés tels quels)', schema: { type: 'string' } };
  const err = { description: 'Erreur', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
  return {
    openapi: '3.1.0',
    info: {
      title: 'Agent Base Memory API',
      version: VERSION,
      description: 'Base de connaissances Markdown partagée entre agents IA. Authentification : en-tête `Authorization: Bearer abm_...` (jeton créé dans Réglages > Jetons d\'agents).',
    },
    servers: [{ url: `${serverUrl}/api/v1` }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: {
        NoteMeta: {
          type: 'object',
          properties: {
            path: { type: 'string' }, name: { type: 'string' }, folder: { type: 'string' }, title: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } }, size: { type: 'integer' }, mtime: { type: 'string', format: 'date-time' },
            version: { type: 'string', description: 'Empreinte du contenu, à renvoyer dans expected_version / If-Match' },
          },
        },
        Note: {
          allOf: [{ $ref: '#/components/schemas/NoteMeta' }, {
            type: 'object',
            properties: {
              content: { type: 'string' }, links: { type: 'array', items: { type: 'string' } },
              backlinks: { type: 'array', items: { type: 'string' } }, attachments: { type: 'array', items: { type: 'string' } },
              frontmatter: { type: 'object' },
            },
          }],
        },
        Error: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' }, currentVersion: { type: 'string' } } },
        Image: { type: 'object', properties: { path: { type: 'string' }, markdown: { type: 'string' }, wikiEmbed: { type: 'string' }, url: { type: 'string' }, size: { type: 'integer' }, mimeType: { type: 'string' } } },
      },
    },
    paths: {
      '/notes': {
        get: { operationId: 'listNotes', summary: 'Lister les notes', parameters: [{ name: 'folder', in: 'query', schema: { type: 'string' } }, { name: 'tag', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: { notes: { type: 'array', items: { $ref: '#/components/schemas/NoteMeta' } } } } } } } } },
        post: { operationId: 'createNote', summary: 'Créer une note', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['path'], properties: { path: { type: 'string' }, content: { type: 'string' }, overwrite: { type: 'boolean' } } } } } }, responses: { 201: { description: 'Créée' }, 409: err } },
      },
      '/notes/{path}': {
        get: { operationId: 'readNote', summary: 'Lire une note', parameters: [pathParam], responses: { 200: { description: 'OK', content: { 'application/json': { schema: note } } }, 404: err } },
        put: { operationId: 'writeNote', summary: 'Créer ou remplacer une note (avec un jeton : expected_version obligatoire pour remplacer, ou overwrite=true)', parameters: [pathParam, { name: 'If-Match', in: 'header', schema: { type: 'string' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['content'], properties: { content: { type: 'string' }, expected_version: { type: 'string' }, overwrite: { type: 'boolean' } } } }, 'text/markdown': { schema: { type: 'string' } } } }, responses: { 200: { description: 'Modifiée' }, 201: { description: 'Créée' }, 409: err } },
        delete: { operationId: 'deleteNote', summary: 'Supprimer une note', parameters: [pathParam], responses: { 200: { description: 'Supprimée' }, 404: err } },
      },
      '/notes/{path}/append': { post: { operationId: 'appendToNote', summary: 'Ajouter du texte à la fin d\'une note', parameters: [pathParam], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['content'], properties: { content: { type: 'string' }, heading: { type: 'string' } } } } } }, responses: { 200: { description: 'OK' } } } },
      '/notes/{path}/move': { post: { operationId: 'moveNote', summary: 'Déplacer ou renommer (met à jour les [[liens]])', parameters: [pathParam], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['to'], properties: { to: { type: 'string' } } } } } }, responses: { 200: { description: 'OK' }, 409: err } } },
      '/notes/{path}/related': { get: { operationId: 'getRelatedNotes', summary: 'Notes proches pas encore reliées (liens à proposer)', parameters: [pathParam, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 30 } }], responses: { 200: { description: 'OK' } } } },
      '/notes/{path}/backlinks': { get: { operationId: 'getBacklinks', summary: 'Rétroliens', parameters: [pathParam], responses: { 200: { description: 'OK' } } } },
      '/notes/{path}/history': { get: { operationId: 'getHistory', summary: 'Historique Git de la note', parameters: [pathParam], responses: { 200: { description: 'OK' } } } },
      '/search': { get: { operationId: 'searchNotes', summary: 'Recherche plein texte', parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }, { name: 'limit', in: 'query', schema: { type: 'integer' } }, { name: 'tag', in: 'query', schema: { type: 'string' } }, { name: 'folder', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'OK' } } } },
      '/graph': { get: { operationId: 'getGraph', summary: 'Carte des notes (nœuds et liens)', parameters: [{ name: 'center', in: 'query', schema: { type: 'string' } }, { name: 'depth', in: 'query', schema: { type: 'integer' } }, { name: 'tags', in: 'query', schema: { type: 'boolean' } }], responses: { 200: { description: 'OK' } } } },
      '/tags': { get: { operationId: 'listTags', summary: 'Tags et nombre de notes', responses: { 200: { description: 'OK' } } } },
      '/folders': {
        get: { operationId: 'listFolders', summary: 'Dossiers', responses: { 200: { description: 'OK' } } },
        post: { operationId: 'createFolder', summary: 'Créer un dossier (vide)', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['path'], properties: { path: { type: 'string', example: 'projets/2027' } } } } } }, responses: { 201: { description: 'Créé' } } },
      },
      '/folders/{path}': { delete: { operationId: 'deleteFolder', summary: 'Supprimer un dossier vide', parameters: [{ name: 'path', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Supprimé' }, 409: { description: 'Dossier pas vide' } } } },
      '/screenshot': { get: { operationId: 'screenshot', summary: 'Capture d\'écran PNG du rendu (service « rendu » nécessaire)', parameters: [
        { name: 'path', in: 'query', required: true, schema: { type: 'string' } },
        { name: 'slide', in: 'query', schema: { type: 'integer', minimum: 1 } },
        { name: 'device', in: 'query', schema: { type: 'string', enum: ['ordinateur', 'tablette', 'telephone'] } },
        { name: 'width', in: 'query', schema: { type: 'integer', minimum: 320, maximum: 2560 } },
        { name: 'full_page', in: 'query', schema: { type: 'boolean' } },
        { name: 'theme', in: 'query', schema: { type: 'string' } },
      ], responses: { 200: { description: 'Image PNG', content: { 'image/png': {} } }, 503: { description: 'Service de rendu non activé' } } } },
      '/images': {
        get: { operationId: 'listImages', summary: 'Images du coffre', responses: { 200: { description: 'OK' } } },
        post: { operationId: 'uploadImage', summary: 'Envoyer une image et, avec insert_into, la placer dans une note, une présentation ou un document .html', parameters: [{ name: 'note', in: 'query', schema: { type: 'string' }, description: 'Note qui contiendra l\'image (pour un lien relatif)' }, { name: 'filename', in: 'query', schema: { type: 'string' } }, { name: 'insert_into', in: 'query', schema: { type: 'string' }, description: 'Note .md, présentation .slides.md ou document .html où placer l\'image' }, { name: 'slide', in: 'query', schema: { type: 'integer', minimum: 1 }, description: 'Présentation : n° de la diapo (par défaut la dernière)' }, { name: 'caption', in: 'query', schema: { type: 'string' } }], requestBody: { required: true, content: { 'image/*': { schema: { type: 'string', format: 'binary' } }, 'application/json': { schema: { type: 'object', required: ['data_base64'], properties: { filename: { type: 'string' }, data_base64: { type: 'string' }, note_path: { type: 'string' }, insert_into: { type: 'string' }, slide: { type: 'integer', minimum: 1 }, caption: { type: 'string' } } } } } }, responses: { 201: { description: 'Créée', content: { 'application/json': { schema: { $ref: '#/components/schemas/Image' } } } }, 400: err } },
      },
      '/files': {
        get: { operationId: 'listFiles', summary: 'Fichiers qui ne sont pas des notes (documents, tableurs, code, Office, PDF, images)', parameters: [{ name: 'kind', in: 'query', schema: { type: 'string' } }, { name: 'folder', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'OK' } } },
        post: { operationId: 'uploadFile', summary: 'Envoyer un fichier (ne remplace jamais sauf overwrite=true)', parameters: [{ name: 'path', in: 'query', schema: { type: 'string' } }, { name: 'overwrite', in: 'query', schema: { type: 'boolean' } }], requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } }, 'application/json': { schema: { type: 'object', required: ['path', 'data_base64'], properties: { path: { type: 'string' }, data_base64: { type: 'string' }, overwrite: { type: 'boolean' } } } } } }, responses: { 201: { description: 'Créé' }, 400: err } },
      },
      '/files/{path}': {
        get: { operationId: 'readFile', summary: 'Lire un fichier texte (document, tableur, code, txt)', parameters: [pathParam], responses: { 200: { description: 'OK' }, 404: err } },
        put: { operationId: 'writeFile', summary: 'Créer ou remplacer un fichier texte (avec un jeton : expected_version obligatoire pour remplacer, ou overwrite=true)', parameters: [pathParam, { name: 'If-Match', in: 'header', schema: { type: 'string' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['content'], properties: { content: { type: 'string' }, expected_version: { type: 'string' }, overwrite: { type: 'boolean' } } } }, 'text/plain': { schema: { type: 'string' } } } }, responses: { 200: { description: 'Modifié' }, 201: { description: 'Créé' }, 409: err } },
        delete: { operationId: 'deleteFile', summary: 'Supprimer un fichier (reste dans l\'historique Git)', parameters: [pathParam], responses: { 200: { description: 'Supprimé' }, 404: err } },
      },
      '/files/{path}/move': { post: { operationId: 'moveFile', summary: 'Déplacer ou renommer un fichier', parameters: [pathParam], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['to'], properties: { to: { type: 'string' } } } } } }, responses: { 200: { description: 'OK' }, 409: err } } },
      '/files/{path}/history': { get: { operationId: 'getFileHistory', summary: 'Historique Git du fichier', parameters: [pathParam], responses: { 200: { description: 'OK' } } } },
      '/status': { get: { operationId: 'status', summary: 'État et statistiques', responses: { 200: { description: 'OK' } } } },
    },
  };
}
