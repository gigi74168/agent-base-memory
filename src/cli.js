#!/usr/bin/env node
// Outils de secours, à lancer dans le conteneur :  docker exec -it agent-base-memory node src/cli.js <commande>
import { loadConfig } from './config.js';
import { AuthStore } from './auth.js';

const [cmd, ...args] = process.argv.slice(2);
const config = loadConfig();
const auth = await new AuthStore(config.dataDir).init();

switch (cmd) {
  case 'reset-account':
    await auth.resetAccount();
    console.log('Compte effacé (notes et jetons conservés). Redémarre le conteneur : un nouveau code d\'installation s\'affichera dans les logs.');
    break;
  case 'create-token': {
    const [name, scope = 'write'] = args;
    const t = await auth.createToken({ name, scope });
    console.log(`Jeton « ${t.name} » (${t.scope}) : ${t.token}\nGarde-le : il ne sera plus affiché.`);
    break;
  }
  case 'list-tokens':
    console.table(auth.listTokens());
    break;
  case 'revoke-token':
    await auth.revokeToken(args[0]);
    console.log('Jeton révoqué.');
    break;
  default:
    console.log('Commandes : reset-account | create-token <nom> [read|write] | list-tokens | revoke-token <id>');
}
