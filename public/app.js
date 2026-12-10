const $ = s => document.querySelector(s);
const box = $('#messages'), input = $('#input'), form = $('#form'), send = $('#send');
const camInput = $('#cam-input'), galInput = $('#gal-input'), micBtn = $('#mic-btn');
const previewWrap = $('#preview-wrap'), previewImg = $('#preview-img'), removeImg = $('#remove-img');

$('#y').textContent = new Date().getFullYear();
const KEY = 'uzai-chat';
let hist = JSON.parse(localStorage.getItem(KEY) || '[]');
let pendingImage = null;

const hhmm = t => new Date(t).toLocaleTimeString('uz', {hour: '2-digit', minute: '2-digit'});

function compressImage(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 1024;
        let w = img.width, h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
          else { w = Math.round(w * maxDim / h); h = maxDim; }
        }
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

async function handleFileSelect(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  pendingImage = await compressImage(file);
  previewImg.src = pendingImage;
  previewWrap.hidden = false;
  input.focus();
}

camInput.onchange = handleFileSelect;
galInput.onchange = handleFileSelect;
removeImg.onclick = () => {
  pendingImage = null;
  camInput.value = '';
  galInput.value = '';
  previewWrap.hidden = true;
};

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRec) {
  const rec = new SpeechRec();
  rec.lang = 'uz-UZ';
  rec.interimResults = false;

  micBtn.onclick = () => {
    if (micBtn.classList.contains('recording')) rec.stop();
    else { try { rec.start(); } catch {} }
  };
  rec.onstart = () => {
    micBtn.classList.add('recording');
    input.placeholder = "Gapiring, eshityapman...";
  };
  rec.onresult = (e) => {
    const txt = e.results[0][0].transcript;
    input.value += (input.value ? ' ' : '') + txt;
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
  };
  rec.onend = () => {
    micBtn.classList.remove('recording');
    input.placeholder = "UzAI ga xabar yozing...";
  };
} else {
  micBtn.style.display = 'none';
}

function speakText(text, btn) {
  if (!('speechSynthesis' in window)) return;
  if (speechSynthesis.speaking) {
    speechSynthesis.cancel();
    btn.textContent = '🔊 Eshitish';
    return;
  }
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'uz-UZ';
  btn.textContent = '⏹ To‘xtatish';
  u.onend = () => btn.textContent = '🔊 Eshitish';
  u.onerror = () => btn.textContent = '🔊 Eshitish';
  speechSynthesis.speak(u);
}

function add(role, text, img = null, t = Date.now(), save = true) {
  const d = document.createElement('div');
  d.className = 'msg ' + role;

  if (img) {
    const im = document.createElement('img');
    im.src = img;
    im.className = 'chat-img';
    d.append(im);
  }

  const bodyTxt = document.createElement('div');
  bodyTxt.textContent = text;
  d.append(bodyTxt);

  const foot = document.createElement('div');
  foot.className = 'msg-foot';
  const tm = document.createElement('time');
  tm.textContent = hhmm(t);
  foot.append(tm);

  if (role === 'bot') {
    const acts = document.createElement('div');
    acts.className = 'msg-actions';

    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.textContent = '🔊 Eshitish';
    speakBtn.onclick = () => speakText(text, speakBtn);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = '📋 Nusxa';
    copyBtn.onclick = () => {
      navigator.clipboard.writeText(text);
      copyBtn.textContent = '✅ Olindi';
      setTimeout(() => copyBtn.textContent = '📋 Nusxa', 1500);
    };

    acts.append(speakBtn, copyBtn);
    foot.append(acts);
  }

  d.append(foot);
  box.append(d);
  box.scrollTop = box.scrollHeight;

  if (save) {
    hist.push({role, text, t});
    localStorage.setItem(KEY, JSON.stringify(hist.slice(-30)));
  }
}

function greet() {
  add('bot', "Assalomu alaykum! Men UzAI Assistantman. Yozishingiz, ovozli xabar yuborishingiz yoki kamera orqali rasm tashlashingiz mumkin!", null, Date.now(), false);
}

function render() {
  box.innerHTML = '';
  hist.length ? hist.forEach(m => add(m.role, m.text, null, m.t, false)) : greet();
}

async function reply(latestImage) {
  const messages = hist.slice(-15).map((m, idx, arr) => {
    const item = {role: m.role === 'bot' ? 'assistant' : 'user', content: m.text};
    if (idx === arr.length - 1 && latestImage) item.image = latestImage;
    return item;
  });

  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({messages}),
      signal: ctl.signal
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return {error: d.error || "Server xatosi (" + r.status + ")."};
    if (d.demo) return {text: "Demo rejim: UZAI_API_KEY sozlanmagan."};
    return {text: d.reply};
  } catch (e) {
    return {error: e.name === 'AbortError' ? "Javob juda uzoq kechikdi." : "Internetga ulanib bo'lmadi."};
  } finally {
    clearTimeout(to);
  }
}

async function submit(rawText) {
  const text = rawText.trim() || (pendingImage ? "Ushbu rasmni tushuntirib bering." : "");
  if ((!text && !pendingImage) || send.disabled) return;

  const imgToSend = pendingImage;
  add('user', text, imgToSend);

  input.value = '';
  input.style.height = 'auto';
  removeImg.onclick();
  send.disabled = true;
  send.classList.add('busy');

  const t = document.createElement('div');
  t.className = 'msg bot typing';
  t.innerHTML = '<i></i><i></i><i></i>';
  box.append(t);
  box.scrollTop = box.scrollHeight;

  const r = await reply(imgToSend);
  t.remove();

  if (r.error) {
    const d = document.createElement('div');
    d.className = 'msg err';
    d.textContent = '⚠️ ' + r.error;
    box.append(d);
    box.scrollTop = box.scrollHeight;
  } else {
    add('bot', r.text);
  }

  send.disabled = false;
  send.classList.remove('busy');
  input.focus();
}

form.onsubmit = e => { e.preventDefault(); submit(input.value); };
input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } };
input.oninput = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; };
$('#chips').onclick = e => { if (e.target.tagName === 'BUTTON') submit(e.target.textContent); };
$('#clear').onclick = () => { hist = []; localStorage.removeItem(KEY); render(); };

render();
  
