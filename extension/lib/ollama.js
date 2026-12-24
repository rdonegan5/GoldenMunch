// Talks to Ollama on this PC only. Nothing here can reach another machine: the address must be
// localhost / 127.0.0.1 / [::1] (isLocalUrl), checked before every call.
import { MODEL_SCHEMA, buildPrompt } from './capture.js';

export const DEFAULT_OLLAMA = 'http://localhost:11434';

export function isLocalUrl(url) {
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

// Fallback order, best first. Any installed model whose name starts with one of these is used.
export const VISION_MODELS = ['qwen2.5vl', 'qwen3-vl', 'gemma3', 'llama3.2-vision', 'minicpm-v', 'llava-llama3', 'llava', 'granite3.2-vision', 'moondream'];
export const TEXT_MODELS = ['qwen3', 'qwen2.5', 'llama3.2', 'llama3.1', 'gemma2', 'mistral', 'phi4', 'phi3'];

const isVisionModel = (m) =>
  VISION_MODELS.some((p) => m.name.startsWith(p)) ||
  (m.details?.families || []).some((f) => /clip|mllama|vision/i.test(f)) ||
  /vision|[-_]vl\b|llava/i.test(m.name);

// Picks models from what is installed: { vision, text } names (either may be null).
// preferred: the user's choice in settings ('' = automatic).
export function pickModels(installed, preferred = '') {
  const list = (installed || []).filter((m) => m && typeof m.name === 'string');
  const rank = (prefixes, pool) => {
    for (const p of prefixes) {
      const hit = pool.find((m) => m.name.startsWith(p));
      if (hit) return hit.name;
    }
    return null;
  };
  const vision = list.filter(isVisionModel);
  const text = list.filter((m) => !isVisionModel(m) && !/embed/i.test(m.name));
  const pref = preferred && list.find((m) => m.name === preferred || m.name === `${preferred}:latest`);
  if (pref) return isVisionModel(pref) ? { vision: pref.name, text: rank(TEXT_MODELS, text) } : { vision: null, text: pref.name };
  return { vision: rank(VISION_MODELS, vision) || vision[0]?.name || null, text: rank(TEXT_MODELS, text) || text[0]?.name || null };
}

async function call(fetchFn, url, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (res.status === 403) throw new Error('Ollama refused the extension (403): set OLLAMA_ORIGINS, see the install guide');
    if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`Ollama took longer than ${Math.round(timeoutMs / 1000)} s`);
    if (e instanceof TypeError) throw new Error('Ollama is not running (or not reachable on this PC)');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function listModels(base = DEFAULT_OLLAMA, fetchFn = fetch) {
  if (!isLocalUrl(base)) throw new Error('Only a local Ollama address is allowed');
  const data = await call(fetchFn, `${base.replace(/\/+$/, '')}/api/tags`, null, 5000);
  return Array.isArray(data.models) ? data.models : [];
}

// One extraction call. image: base64 JPEG without the data: prefix, or null.
// Returns the model's raw reply text.
export async function extract({ base = DEFAULT_OLLAMA, model, text, image = null, timeoutMs = 180000 }, fetchFn = fetch) {
  if (!isLocalUrl(base)) throw new Error('Only a local Ollama address is allowed');
  const message = { role: 'user', content: buildPrompt(text, { hasImage: !!image }) };
  if (image) message.images = [image];
  const data = await call(
    fetchFn,
    `${base.replace(/\/+$/, '')}/api/chat`,
    { model, messages: [message], stream: false, format: MODEL_SCHEMA, options: { temperature: 0 }, keep_alive: '5m' },
    timeoutMs,
  );
  return data?.message?.content ?? '';
}

// The fallback chain: vision model with the screenshot, then a text model, then nothing (the
// caller uses the text rules). Returns { name, reply, usedImage } or { error } .
export async function extractWithFallback({ base, preferred, text, image }, fetchFn = fetch) {
  let installed;
  try {
    installed = await listModels(base, fetchFn);
  } catch (e) {
    return { error: e.message };
  }
  const { vision, text: textModel } = pickModels(installed, preferred);
  const tries = [];
  if (vision) tries.push({ name: vision, image });
  if (textModel) tries.push({ name: textModel, image: null });
  else if (vision && image) tries.push({ name: vision, image: null });
  if (!tries.length) return { error: 'no Ollama model installed (try: ollama pull qwen2.5vl:7b)' };
  let lastError = '';
  for (const t of tries) {
    try {
      const reply = await extract({ base, model: t.name, text, image: t.image }, fetchFn);
      return { name: t.name, reply, usedImage: !!t.image };
    } catch (e) {
      lastError = e.message;
      if (/not running|refused/.test(lastError)) break;
    }
  }
  return { error: lastError };
}
