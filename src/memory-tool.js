// v0.20 : mémoire de l'IA d'un chat à l'autre. L'IA retient un fait utile avec l'outil « remember » ;
// la liste se voit et se modifie dans Réglages › IA › Mémoire.
export const REMEMBER_TOOL = {
  type: 'function',
  function: {
    name: 'remember',
    description: 'Save one short, lasting fact about the user (a preference, a project, a person who matters to them) so you know it in future chats. Only for things they would want remembered; never passwords, keys, health or money details. They can see and delete what you saved.',
    parameters: { type: 'object', properties: { fact: { type: 'string', description: 'One sentence, in the user\'s language.' } }, required: ['fact'] },
  },
};
export const REMEMBER_HINT = 'When the user tells you something lasting about themselves that will help in future chats, call the remember tool once with one short sentence. Do not announce it at length.';
