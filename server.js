// Zero-dependency server: static frontend + POST /api/chat (AI key stays server-side).
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 8080;
const PUB = path.join(__dirname, 'public');
// Always Google Gemini, called directly. Only UZAI_API_KEY is needed; UZAI_MODEL is optional.
const KEY = (process.env.UZAI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
const mm = (process.env.UZAI_MODEL || '').match(/gemini[\w.\-]*/i); // tolerate junk like "3. gemini-2.0-flash"
const MODEL = mm ? mm[0] : 'gemini-flash-latest';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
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
    const r = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-goog-api-key': KEY},
      body: JSON.stringify({
        systemInstruction: {parts: [{text: SYSTEM}]},
        contents: msgs.map(m => ({role: m.role === 'assistant' ? 'model' : 'user', parts: [{text: m.content}]})),
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!r.ok) {
      console.error('provider error', r.status, (await r.text()).slice(0, 300));
      const m = r.status === 401 || r.status === 403 || r.status === 400 ? "AI kaliti noto'g'ri. Administrator sozlamalarni tekshirishi kerak."
        : r.status === 429 ? "AI xizmati band yoki limit tugagan. Birozdan so'ng urinib ko'ring."
        : "AI xizmatidan xatolik keldi. Qayta urinib ko'ring.";
      return json(res, 502, {error: m});
    }
    const j = await r.json();
    const reply = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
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
  let f = path.normalize(path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end('Topilmadi'); }
    res.writeHead(200, {'Content-Type': MIME[path.extname(f)] || 'application/octet-stream'});
    res.end(d);
  });
}).listen(PORT, '0.0.0.0', () => console.log('UzAI on', PORT, KEY ? `(Gemini: ${MODEL})` : '(demo mode)'));
