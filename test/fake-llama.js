// Faux llama-server pour les tests : mêmes chemins, mêmes champs et mêmes erreurs que le vrai
// (relevés sur un llama-server compilé et dans tools/server/README.md). Réglable à chaud via « opt ».
import http from 'node:http';

export function fakeLlama(over = {}) {
  const opt = {
    key: '', nCtx: 4096, nTrain: 32768, loading: false, slots: true, metrics: true, props: true, infill: true, count: true,
    router: false, status: { 'qwen-coder': 'loaded', 'gemma-vision': 'unloaded' }, reply: 'Bonjour Paul', prompt: 20, cached: 0, busy: 0, stop: 'stop', vision: false, perToken: 0, thinkText: '', replies: null, sleeping: false, delay: 0, ...over,
  };
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    let body = null; try { body = JSON.parse(raw); } catch { /* GET */ }
    calls.push({ method: req.method, path: p, query: u.search, auth: req.headers.authorization || '', body });
    const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
    const err = (code, type, message, extra = {}) => json({ error: { code, message, type, ...extra } }, code);
    if (opt.key && !/^(\/v1)?\/health$/.test(p) && req.headers.authorization !== `Bearer ${opt.key}`) return err(401, 'authentication_error', 'Invalid API Key');
    if (opt.loading) return err(503, 'unavailable_error', 'Loading model');
    if (p === '/health') return json({ status: 'ok' });
    const meta = { vocab_type: 2, n_vocab: 151936, n_ctx: opt.nCtx, n_ctx_train: opt.nTrain, n_embd: 1024, n_params: 7615616512, size: 4683073536, ftype: 'Q4_K - Medium' };
    const model = body?.model || u.searchParams.get('model') || '';
    if (opt.router && (p === '/models/load' || p === '/models/unload')) {
      const load = p.endsWith('/load');
      if (!opt.status[body?.model]) return err(load ? 404 : 400, load ? 'not_found_error' : 'invalid_request_error', 'model is not found');
      if ((opt.status[body.model] === 'loaded') === load) return err(400, 'invalid_request_error', load ? 'model is already running' : 'model is not running');
      opt.status[body.model] = load ? 'loaded' : 'unloaded';
      return json({ success: true });
    }
    if (opt.router && p !== '/v1/models' && (p !== '/props' || model)) {
      if (!model) return err(400, 'invalid_request_error', 'model name is missing from the request');
      if (!opt.status[model]) return err(400, 'invalid_request_error', `model '${model}' not found`);
      if (opt.status[model] !== 'loaded') { if (u.searchParams.get('autoload') === 'false') return err(400, 'invalid_request_error', 'model is not loaded'); opt.status[model] = 'loaded'; }
    }
    if (p === '/v1/models') {
      if (!opt.router) return json({ object: 'list', data: [{ id: '/models/qwen2.5-coder-7b-Q4_K_M.gguf', aliases: [], object: 'model', architecture: { input_modalities: ['text'], output_modalities: ['text'] }, owned_by: 'llamacpp', meta }] });
      return json({ object: 'list', data: Object.entries(opt.status).map(([id, value]) => ({ id, aliases: [], object: 'model', owned_by: 'llamacpp', status: { value, args: ['llama-server', '--api-key', 'secret-du-routeur'] },
        architecture: { input_modalities: id.includes('vision') ? ['text', 'image'] : ['text'], output_modalities: ['text'] }, context_length: opt.nTrain, ...(value === 'loaded' ? { meta } : {}) })) });
    }
    if (p === '/props') {
      if (!opt.props) return err(404, 'not_found_error', 'File Not Found');
      if (opt.router && !model) return json({ role: 'router', max_instances: 4, models_autoload: true, model_alias: 'llama-server', model_path: 'none', default_generation_settings: { params: null, n_ctx: 0 }, build_info: 'b9999-abcdef0' });
      return json({ default_generation_settings: { params: {}, n_ctx: opt.nCtx }, total_slots: 2, model_alias: 'x', model_ftype: 'Q4_K - Medium', model_path: '/home/paul/modeles/qwen2.5-coder-7b-Q4_K_M.gguf',
        modalities: { vision: opt.vision, audio: false }, endpoint_slots: opt.slots, endpoint_props: false, endpoint_metrics: opt.metrics, chat_template: '{% if enable_thinking %}<think>{% endif %}',
        chat_template_caps: { supports_tools: true, supports_tool_calls: true, supports_preserve_reasoning: false }, build_info: 'b9999-abcdef0', is_sleeping: opt.sleeping, connect_code: 'CODE-SECRET' });
    }
    if (p === '/slots') {
      if (!opt.slots) return err(501, 'not_supported_error', 'This server does not support slots endpoint. Start it with `--slots`');
      return json([0, 1].map((id) => ({ id, n_ctx: opt.nCtx, speculative: false, is_processing: id < opt.busy, id_task: 3, n_prompt_tokens: 1000 * (id + 1), prompt: 'message privé d\'un autre client', next_token: [{ n_decoded: 12, n_remain: -1 }] })));
    }
    if (p === '/metrics') {
      if (!opt.metrics) return err(501, 'not_supported_error', 'This server does not support metrics endpoint. Start it with `--metrics`');
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
      return res.end('# HELP llamacpp:prompt_tokens_total Number of prompt tokens processed.\n# TYPE llamacpp:prompt_tokens_total counter\nllamacpp:prompt_tokens_total 9000\nllamacpp:prompt_seconds_total 10\nllamacpp:tokens_predicted_total 2500\nllamacpp:tokens_predicted_seconds_total 50\nllamacpp:predicted_tokens_seconds 0\nllamacpp:requests_processing 0\nllamacpp:requests_deferred 0\nllamacpp:n_tokens_max 3000\n');
    }
    // perToken : le prompt est compté pour de vrai (caractères par token), comme le ferait un tokenizer
    if (opt.perToken && body?.messages) opt.prompt = Math.ceil(JSON.stringify([body.messages, body.tools || '']).replace(/data:image[^"]*/g, '').length / opt.perToken);
    if (p === '/v1/chat/completions/input_tokens') return opt.count ? json({ object: 'response.input_tokens', input_tokens: opt.prompt }) : err(404, 'not_found_error', 'File Not Found');
    if (p === '/apply-template') return json({ prompt: 'x' });
    if (p === '/tokenize') return json({ tokens: Array.from({ length: opt.prompt }, (_, i) => i) });
    const n = opt.out === 'full' ? Math.max(1, opt.nCtx - opt.prompt - 1) : opt.out || 8;
    const timings = { cache_n: opt.cached, prompt_n: opt.prompt - opt.cached, prompt_ms: 100, prompt_per_second: (opt.prompt - opt.cached) * 10, predicted_n: n, predicted_ms: 200, predicted_per_second: 33.3 };
    if (p === '/infill') {
      if (!opt.infill) return err(501, 'not_supported_error', 'Infill is not supported by this model: prefix token is missing. suffix token is missing. middle token is missing. ');
      return json({ index: 0, content: 'a + b;', stop: true, model, tokens_predicted: n, tokens_evaluated: opt.prompt, truncated: false, stop_type: 'eos', timings });
    }
    if (p === '/v1/chat/completions') {
      if (!opt.vision && /"image_url"/.test(raw)) return err(500, 'server_error', 'image input is not supported - hint: if this is unexpected, you may need to provide the mmproj');
      if (opt.prompt >= opt.nCtx) return err(400, 'exceed_context_size_error', `request (${opt.prompt} tokens) exceeds the available context size (${opt.nCtx} tokens), try increasing it`, { n_prompt_tokens: opt.prompt, n_ctx: opt.nCtx });
      if (!body.stream) return json({ choices: [{ finish_reason: 'stop', index: 0, message: { role: 'assistant', content: 'a - b;' } }], usage: { completion_tokens: n, prompt_tokens: opt.prompt }, timings });
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const say = (o) => res.write(`data: ${JSON.stringify({ object: 'chat.completion.chunk', model, ...o })}\n\n`);
      const delta = (d) => ({ choices: [{ finish_reason: null, index: 0, delta: d }] });
      if (body.return_progress) {
        for (const processed of [opt.cached, Math.round(opt.prompt / 2), opt.prompt]) {
          say({ ...delta({ role: 'assistant', content: null }), prompt_progress: { total: opt.prompt, cache: opt.cached, processed, time_ms: 5 } });
          if (opt.delay) await new Promise((r) => setTimeout(r, opt.delay));
        }
      }
      if (opt.failMid) { say({ error: { code: 500, message: 'Context size has been exceeded.', type: 'server_error' } }); return res.end(); }
      // replies(body, n) : { text, tools: [{ name, args }] }, pour jouer une réponse à outils
      const turn = opt.replies?.(body, calls.filter((c) => c.path === p).length) || { text: opt.reply };
      if (opt.thinkText) say(delta({ reasoning_content: opt.thinkText }));
      (turn.tools || []).forEach((t, index) => say(delta({ tool_calls: [{ index, id: `c${calls.length}_${index}`, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.args) } }] })));
      for (const w of (turn.text || '').split(/(?<= )/)) say(delta({ content: w }));
      say({ choices: [{ finish_reason: turn.tools ? 'tool_calls' : opt.stop, index: 0, delta: {} }] });
      say({ choices: [], usage: { completion_tokens: n, prompt_tokens: opt.prompt, total_tokens: n + opt.prompt, prompt_tokens_details: { cached_tokens: opt.cached } }, timings });
      return res.end('data: [DONE]\n\n');
    }
    return err(404, 'not_found_error', 'File Not Found');
  });
  return {
    opt, calls,
    listen: () => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`))),
    close: () => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
  };
}
