const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const PORT = process.env.PORT || 8080;
const PUB = path.join(__dirname, 'public');
const KEY = (process.env.UZAI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
let MODEL = (process.env.UZAI_MODEL || '').trim() || 'llama-3.3-70b-versatile';
const VISION_MODELS = new Array(
'meta-llama/llama-4-scout-17b-16e-instruct',
'meta-llama/llama-4-maverick-17b-128e-instruct',
'llama-3.2-90b-vision-preview',
'llama-3.2-11b-vision-preview'
);
const PREFERRED = new Array('llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'gemma2-9b-it');
const GROQ_MODELS = 'https://api.groq.com/openai/v1/models';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const SYSTEM = process.env.UZAI_SYSTEM_PROMPT ||
"Siz UzAI Assistant — o'zbek tilidagi aqlli yordamchisiz. Foydalanuvchi boshqa til so'ramasa, doim aniq va do'stona o'zbek tilida (lotin yozuvida) javob bering.";
const MIME = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
const ICON_PNG = (() => {
const w = 512, h = 512, raw = Buffer.alloc((w * 4 + 1) * h);
for (let y = 0; y < h; y++) {
raw.writeUInt8(0, y * (w * 4 + 1));
for (let x = 0; x < w; x++) {
const i = y * (w * 4 + 1) + 1 + x * 4;
const inU = (x > 150 && x < 200 && y > 130 && y < 360) || (x > 312 && x < 362 && y > 130 && y < 360) || (x > 150 && x < 362 && y > 320 && y < 370);
raw.writeUInt8(inU ? 255 : 34, i);
raw.writeUInt8(inU ? 255 : 211, i + 1);
raw.writeUInt8(inU ? 255 : 238, i + 2);
raw.writeUInt8(255, i + 3);
}
}
const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.writeUInt8(8, 8); ihdr.writeUInt8(6, 9);
return Buffer.concat([Buffer.from(new Array(137,80,78,71,13,10,26,10)), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
})();
async function pickModel(isVision = false) {
const r = await fetch(GROQ_MODELS, {headers: {Authorization: 'Bearer ' + KEY}, signal: AbortSignal.timeout(15000)});
if (!r.ok) return null;
const bodyData = await r.json();
const ids = (bodyData.data || new Array()).map(m => m.id).filter(id => !/whisper|tts|guard|embed|playai|orpheus/i.test(id));
if (isVision) return VISION_MODELS.find(m => ids.includes(m)) || ids.find(id => /vision|scout|maverick/i.test(id)) || null;
return PREFERRED.find(m => ids.includes(m) && m !== MODEL) || ids.find(id => id !== MODEL) || null;
}
const callGroq = (msgs, useModel) => fetch(GROQ_URL, {
method: 'POST',
headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY},
body: JSON.stringify({model: useModel, messages: [{role: 'system', content: SYSTEM}, ...msgs]}),
signal: AbortSignal.timeout(45000),
});
const hits = new Map();
function limited(ip) {
const now = Date.now(), a = (hits.get(ip) || new Array()).filter(t => now - t < 60000);
a.push(now); hits.set(ip, a); return a.length > 25;
}
setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (!v.some(t => n - t < 60000)) hits.delete(k); }, 60000).unref();
function json(res, code, obj) {
res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
res.end(JSON.stringify(obj));
}
function body(req) {
return new Promise((ok, no) => {
let s = '';
req.on('data', c => { s += c; if (s.length > 8 * 1024 * 1024) { no(new Error('big')); req.destroy(); } });
req.on('end', () => ok(s));
req.on('error', no);
});
}
async function chat(req, res) {
const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').at(0).trim();
if (limited(ip)) return json(res, 429, {error: "Juda ko'p so'rov. Bir daqiqadan so'ng urinib ko'ring."});
let data;
try { data = JSON.parse(await body(req)); } catch { return json(res, 400, {error: "So'rov noto'g'ri yoki rasm hajmi juda katta."}); }
const rawMsgs = Array.isArray(data.messages) ? data.messages.slice(-15) : new Array();
let hasImage = false;
const allowedRoles = new Array('user', 'assistant');
const msgs = rawMsgs.filter(m => m && allowedRoles.includes(m.role)).map(m => {
if (m.image && typeof m.image === 'string' && m.image.startsWith('data:image/')) {
hasImage = true;
return {role: 'user', content: new Array({type: 'text', text: (m.content || "Ushbu rasmni tahlil qiling.").slice(0, 4000)}, {type: 'image_url', image_url: {url: m.image}})};
}
return {role: m.role, content: String(m.content || '').slice(0, 4000)};
}).filter(m => Array.isArray(m.content) || m.content.trim());
if (!msgs.length || msgs.at(-1).role !== 'user') return json(res, 400, {error: "Xabar bo'sh."});
if (!KEY) return json(res, 200, {demo: true});
try {
let activeModel = MODEL;
let r;
if (hasImage) {
const detected = await pickModel(true).catch(() => null);
const candidates = Array.from(new Set(new Array(detected, ...VISION_MODELS).filter(Boolean)));
for (const m of candidates) {
r = await callGroq(msgs, m);
if (r.ok) break;
}
} else {
r = await callGroq(msgs, activeModel);
if (r.status === 404 || r.status === 403 || r.status === 400) {
const alt = await pickModel(false).catch(() => null);
if (alt) { MODEL = alt; r = await callGroq(msgs, MODEL); }
}
}
if (!r || !r.ok) {
const errBody = r ? await r.json().catch(() => ({})) : {};
const detail = errBody?.error?.message || ("Status: " + (r?.status || "no response"));
console.error("Groq error:", detail);
return json(res, 502, {error: "AI xatosi: " + detail});
}
const j = await r.json();
const firstChoice = j.choices && j.choices.at(0);
const reply = firstChoice && firstChoice.message && firstChoice.message.content;
if (!reply) return json(res, 502, {error: "AI bo'sh javob qaytardi."});
json(res, 200, {reply});
} catch (e) {
json(res, 504, {error: "AI xizmatiga ulanib bo'lmadi."});
}
}
http.createServer((req, res) => {
const url = new URL(req.url, 'http://x');
if (url.pathname === '/api/chat') return req.method === 'POST' ? chat(req, res) : json(res, 405, {error: 'POST kerak'});
if (url.pathname === '/api/status') return json(res, 200, {ai: !!KEY});
if (url.pathname === '/icon.png') { res.writeHead(200, {'Content-Type': 'image/png'}); return res.end(ICON_PNG); }
let f = path.normalize(path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname));
if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
fs.readFile(f, (e, d) => {
if (e) { res.writeHead(404); return res.end('Topilmadi'); }
res.writeHead(200, {'Content-Type': MIME[path.extname(f)] || 'application/octet-stream'});
res.end(d);
});
}).listen(PORT, '0.0.0.0', () => console.log('UzAI on', PORT));
