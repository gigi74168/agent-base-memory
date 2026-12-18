// En CI : écrit tout de suite l'erreur d'un test qui échoue (le rapport « list » ne les donne qu'à la fin,
// et rien n'est écrit si le travail est coupé par la limite de temps).
export default class ErrorsNow {
  onTestEnd(test, result) {
    if (result.status === 'passed' || result.status === 'skipped') return;
    const where = `${test.parent?.project()?.name || ''} › ${test.titlePath().slice(1).join(' › ')}`;
    const msg = (result.errors || []).map((e) => (e.message || String(e.value || '')).replace(/\u001b\[[0-9;]*m/g, '')).join('\n').split('\n').slice(0, 25).join('\n');
    console.log(`\n[échec ${result.retry ? `essai ${result.retry + 1}` : '1er essai'}] ${where}\n${msg}\n`);
  }
}
