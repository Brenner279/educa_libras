/**
 * Cloudflare Worker opcional para guardar a chave Gemini no servidor.
 * Configure GEMINI_API_KEY como Secret e, se desejar, ALLOWED_ORIGIN como
 * variável (ex.: https://seuusuario.github.io). Faça o deploy como Worker.
 */
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowedOrigin = env.ALLOWED_ORIGIN || '*';
    const corsOrigin = allowedOrigin === '*' || origin === allowedOrigin ? (allowedOrigin === '*' ? '*' : origin) : 'null';
    const cors = {
      'Access-Control-Allow-Origin': corsOrigin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin'
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    if (url.pathname !== '/api/generate' || request.method !== 'POST') return new Response('Not found', { status: 404, headers: cors });
    if (corsOrigin === 'null') return Response.json({ error: 'Origem não autorizada.' }, { status: 403, headers: cors });
    if (!env.GEMINI_API_KEY) return Response.json({ error: 'Configure o Secret GEMINI_API_KEY no Worker.' }, { status: 500, headers: cors });
    try {
      const body = await request.json();
      const prompt = String(body.prompt || '').slice(0, 50000);
      const model = String(body.model || 'gemini-3.8-flash').replace(/[^a-zA-Z0-9._-]/g, '');
      if (!prompt.trim()) return Response.json({ error: 'Prompt vazio.' }, { status: 400, headers: cors });
      const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify({ model, store: false, input: [{ type: 'user_input', content: prompt }] })
      });
      const data = await response.json();
      if (!response.ok) return Response.json({ error: data?.error?.message || `Gemini respondeu ${response.status}.` }, { status: response.status, headers: cors });
      const outputSteps = (data.steps || data.interaction?.steps || []).filter(step => step.type === 'model_output');
      const output = outputSteps.flatMap(step => step.content || []).filter(part => part.type === 'text').map(part => part.text || '').join('\n').trim();
      const text = data.output_text || data.interaction?.output_text || output;
      if (!text) return Response.json({ error: 'A IA não retornou texto.' }, { status: 502, headers: cors });
      return Response.json({ text }, { headers: cors });
    } catch (error) {
      return Response.json({ error: error.message || 'Erro interno no Worker.' }, { status: 500, headers: cors });
    }
  }
};
