// Cloudflare Worker: keeps the Groq key secret. Not part of the web app files.
// Secrets/variables: GROQ_API_KEY (secret), ALLOWED_ORIGIN (e.g. https://yourname.github.io)
export default {
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN, 'Access-Control-Allow-Methods': 'POST' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST' || req.headers.get('Origin') !== env.ALLOWED_ORIGIN)
      return new Response('Forbidden', { status: 403, headers: cors });
    const form = await req.formData();
    form.set('model', 'whisper-large-v3');
    form.set('response_format', 'verbose_json');
    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions',
      { method: 'POST', headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` }, body: form });
    return new Response(res.body, { status: res.status, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
};
