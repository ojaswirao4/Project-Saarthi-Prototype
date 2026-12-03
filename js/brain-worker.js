/* The AI assistant's "brain", offline, on this computer's CPU (Transformers.js):
 *  - multilingual-e5-small: turns a sentence into a meaning vector, so a command is understood however it is
 *    phrased, in English, Hindi or Hinglish (compared with example sentences for each action);
 *  - Qwen2.5-0.5B-Instruct: a small chatbot that answers questions about the live situation, word by word.
 * Model files: /models (downloaded once with `python tools/get_speech_model.py`). Nothing is sent anywhere. */
import { pipeline, env, TextStreamer } from '/vendor/transformers/transformers.min.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/models/';
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = '/vendor/transformers/';
env.backends.onnx.wasm.numThreads = 1; // more threads make these models hang at load in this browser (Whisper's worker keeps its threads)

let embedder = null, chat = null;
const loadEmbedder = () => embedder || (embedder = pipeline('feature-extraction', 'Xenova/multilingual-e5-small', { dtype: 'q8', device: 'wasm' })
  .catch(err => { embedder = null; throw err; }));
const loadChat = () => chat || (chat = pipeline('text-generation', 'onnx-community/Qwen2.5-0.5B-Instruct', {
  dtype: 'q8', device: 'wasm',
  progress_callback: p => { if (p.status === 'progress' && /\.onnx$/.test(p.file || '')) postMessage({ type: 'progress', what: 'chat', progress: p.progress }); },
}).catch(err => { chat = null; throw err; }));

self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      await loadEmbedder(); postMessage({ type: 'ready', what: 'embed' });
      if (m.chat) { await loadChat(); postMessage({ type: 'ready', what: 'chat' }); }
      return;
    }
    if (m.type === 'embed') {
      const ex = await loadEmbedder();
      const out = await ex(m.texts.map(t => `query: ${t}`), { pooling: 'mean', normalize: true }); // e5 wants a "query: " prefix
      postMessage({ type: 'embed', id: m.id, vectors: out.tolist() });
      return;
    }
    if (m.type === 'chat') {
      const gen = await loadChat();
      const t0 = performance.now();
      const streamer = new TextStreamer(gen.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: text => postMessage({ type: 'token', id: m.id, text }) });
      const out = await gen(m.messages, { max_new_tokens: m.max || 120, do_sample: false, repetition_penalty: 1.1, streamer });
      const msgs = out[0].generated_text, last = Array.isArray(msgs) ? msgs[msgs.length - 1].content : String(msgs);
      postMessage({ type: 'chat', id: m.id, text: String(last || '').trim(), ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    postMessage({ type: m.type === 'load' ? 'error' : m.type, id: m.id, error: String(err && err.message || err), text: '', vectors: null });
  }
};
