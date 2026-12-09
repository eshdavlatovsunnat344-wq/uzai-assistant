j// Zero-dependency server: static frontend + POST /api/chat (AI key stays server-side).
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 8080;
const PUB = path.join(__dirname, 'public');
// Groq (OpenAI-compatible API), called directly. Only UZAI_API_KEY (gsk_...) is needed.
const KEY = (process.env.UZAI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
let MODEL = (process.env.UZAI_MODEL || '').trim() || 'llama-3.3-70b-versatile';
const PREFERRED = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'gemma2-9b-it'];
const GROQ_MODELS = 'https://api.groq.com/openai/v1/models';
// If the model isn't available to this key, ask Groq which models are, and pick one.
async function pickModel() {
  const r = await fetch(GROQ_MODELS, {headers: {Authorization: 'Bearer ' + KEY}, signal: AbortSignal.timeout(15000)});
  if (!r.ok) return null;
  const ids = ((await r.json()).data || []).map(m => m.id).filter(id => !/whisper|tts|guard|embed|playai|orpheus/i.test(id));
  console.error('models available to this key:', ids.join(', '));
  return PREFERRED.find(m => ids.includes(m) && m !== MODEL) || ids.find(id => id !== MODEL) || null;
}
const callGroq = (msgs) => fetch(GROQ_URL, {
  method: 'POST',
  headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY},
  body: JSON.stringify({model: MODEL, messages: [{role: 'system', content: SYSTEM}, ...msgs]}),
  signal: AbortSignal.timeout(45000),
});
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const SYSTEM = process.env.UZAI_SYSTEM_PROMPT ||
  "Siz UzAI Assistant — o'zbek tilidagi aqlli yordamchisiz. Foydalanuvchi boshqa til so'ramasa, doim aniq va do'stona o'zbek tilida (lotin yozuvida) javob bering.";
const MIME = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};

const hits = new Map(); // ip -> [timestamps]
function limited(ip) {
  const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 60000);
  a.push(now); hits.set(ip, a); return a.length > 20;
}
setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (!v.some(t => n - t < 60000)) hits.delete(k); }, 60000).unref();

function json(res, code, obj) {
  res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((ok, no) => {
    let s = ''; req.on('data', c => { s += c; if (s.length > 40000) { no(new Error('big')); req.destroy(); } });
    req.on('end', () => ok(s)); req.on('error', no);
  });
}

async function chat(req, res) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (limited(ip)) return json(res, 429, {error: "Juda ko'p so'rov. Iltimos, bir daqiqadan so'ng urinib ko'ring."});
  let data;
  try { data = JSON.parse(await body(req)); } catch { return json(res, 400, {error: "So'rov noto'g'ri yoki juda katta."}); }
  const msgs = (Array.isArray(data.messages) ? data.messages : [])
    .filter(m => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string' && m.content.trim())
    .slice(-20).map(m => ({role: m.role, content: m.content.slice(0, 4000)}));
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return json(res, 400, {error: "Xabar bo'sh."});
  if (!KEY) return json(res, 200, {demo: true});
  try {
    let r = await callGroq(msgs);
    if (r.status === 404 || r.status === 403) { // model missing or not permitted for this key
      const alt = await pickModel().catch(() => null);
      if (alt) { console.error(`model ${MODEL} unavailable (${r.status}); switching to ${alt}`); MODEL = alt; r = await callGroq(msgs); }
    }
    if (!r.ok) {
      console.error('provider error', r.status, (await r.text()).slice(0, 300));
      const m = r.status === 401 ? "AI kaliti noto'g'ri. Administrator sozlamalarni tekshirishi kerak."
        : r.status === 404 || r.status === 403 ? "Tanlangan AI modeliga ruxsat yo'q. Groq akkauntida modelni tekshiring."
        : r.status === 429 ? "AI xizmati band yoki limit tugagan. Birozdan so'ng urinib ko'ring."
        : "AI xizmatidan xatolik keldi. Qayta urinib ko'ring.";
      return json(res, 502, {error: m});
    }
    const j = await r.json();
    const reply = j.choices?.[0]?.message?.content;
    if (!reply) return json(res, 502, {error: "AI bo'sh javob qaytardi."});
    json(res, 200, {reply});
  } catch (e) {
    console.error('chat failed', e.name, e.message, e.cause && (e.cause.code || e.cause.message));
    json(res, 504, {error: e.name === 'TimeoutError' ? "AI javobi juda uzoq kechikdi. Qayta urinib ko'ring." : "AI xizmatiga ulanib bo'lmadi."});
  }
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/chat') return req.method === 'POST' ? chat(req, res) : json(res, 405, {error: 'POST kerak'});
  if (url.pathname === '/api/status') return json(res, 200, {ai: !!KEY});
      if (url.pathname === '/icon.png') {
    const zlib = require('zlib');
    const w = 512, h = 512;
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
      raw[y * (w * 4 + 1)] = 0;
      for (let x = 0; x < w; x++) {
        const i = y * (w * 4 + 1) + 1 + x * 4;
        const inU = (x > 150 && x < 200 && y > 130 && y < 360) ||
                    (x > 312 && x < 362 && y > 130 && y < 360) ||
                    (x > 150 && x < 362 && y > 320 && y < 370);
        raw[i] = inU ? 255 : 34;
        raw[i + 1] = inU ? 255 : 211;
        raw[i + 2] = inU ? 255 : 238;
        raw[i + 3] = 255;
      }
    }
    const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
    const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    res.writeHead(200, {'Content-Type': 'image/png'});
    return res.end(png);
      }
  
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    res.writeHead(200, {'Content-Type': 'image/png'});
    return res.end(Buffer.from(png, 'base64'));
    }
  
  let f = path.normalize(path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end('Topilmadi'); }
    res.writeHead(200, {'Content-Type': MIME[path.extname(f)] || 'application/octet-stream'});
    res.end(d);
  });
}).listen(PORT, '0.0.0.0', () => console.log('UzAI on', PORT, KEY ? `(Groq: ${MODEL})` : '(demo mode)'));
  
