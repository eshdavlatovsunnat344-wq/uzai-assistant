const $=s=>document.querySelector(s);
const box=$('#messages'),input=$('#input'),form=$('#form'),send=$('#send');
$('#y').textContent=new Date().getFullYear();
const KEY='uzai-chat';
let hist=JSON.parse(localStorage.getItem(KEY)||'[]');
const hhmm=t=>new Date(t).toLocaleTimeString('uz',{hour:'2-digit',minute:'2-digit'});
function add(role,text,t=Date.now(),save=true){
  const d=document.createElement('div');d.className='msg '+role;
  d.textContent=text;const tm=document.createElement('time');tm.textContent=hhmm(t);d.append(tm);
  box.append(d);box.scrollTop=box.scrollHeight;
  if(save){hist.push({role,text,t});localStorage.setItem(KEY,JSON.stringify(hist))}
}
function greet(){add('bot',"Assalomu alaykum! Men UzAI Assistantman. Sizga qanday yordam bera olaman?")}
function render(){box.innerHTML='';hist.length?hist.forEach(m=>add(m.role,m.text,m.t,false)):greet()}
const DEMO="Hozir demo rejimidaman — haqiqiy AI javoblari uchun serverda UZAI_API_KEY sozlanishi kerak. Savolingiz: «";
function demo(q){
  const s=q.toLowerCase();
  if(/salom|assalom/.test(s))return"Va alaykum assalom! Bugun sizga nimada yordam bera olaman?";
  if(/tanish/.test(s))return"Men UzAI Assistant — o'zbek tilida suhbatlashadigan sun'iy intellekt yordamchisiman.";
  return DEMO+q+"»";
}
async function reply(){
  const messages=hist.slice(-20).map(m=>({role:m.role==='bot'?'assistant':'user',content:m.text}));
  const ctl=new AbortController(),to=setTimeout(()=>ctl.abort(),60000);
  try{
    const r=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages}),signal:ctl.signal});
    const d=await r.json().catch(()=>({}));
    if(!r.ok)return{error:d.error||"Server xatosi ("+r.status+"). Qayta urinib ko'ring."};
    if(d.demo){await new Promise(r=>setTimeout(r,700));return{text:demo(messages.at(-1).content),demo:true}}
    return{text:d.reply};
  }catch(e){
    return{error:e.name==='AbortError'?"Javob juda uzoq kechikdi. Qayta urinib ko'ring.":"Internetga ulanib bo'lmadi. Aloqani tekshiring."};
  }finally{clearTimeout(to)}
}
async function submit(text){
  text=text.trim();if(!text||send.disabled)return;
  add('user',text);input.value='';input.style.height='auto';send.disabled=true;send.classList.add('busy');
  const t=document.createElement('div');t.className='msg bot typing';t.innerHTML='<i></i><i></i><i></i>';box.append(t);box.scrollTop=box.scrollHeight;
  const r=await reply();t.remove();
  if(r.error){const d=document.createElement('div');d.className='msg err';d.textContent='⚠️ '+r.error;box.append(d);box.scrollTop=box.scrollHeight}
  else add('bot',r.text);
  send.disabled=false;send.classList.remove('busy');input.focus();
}
form.onsubmit=e=>{e.preventDefault();submit(input.value)};
input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();form.requestSubmit()}};
input.oninput=()=>{input.style.height='auto';input.style.height=input.scrollHeight+'px'};
$('#chips').onclick=e=>{if(e.target.tagName==='BUTTON')submit(e.target.textContent)};
$('#clear').onclick=()=>{hist=[];localStorage.removeItem(KEY);render()};
render();
