{
if (window.top !== window.self) throw new Error('iframe refusée');
const SRV = 'https://ntfy.sh', ALIVE_MS = 70 * 60e3, PENDING_MS = 5 * 60e3;
// Une page web ne peut pas envoyer le paquet Wake-on-LAN : l'allumage passe par un raccourci de l'appli
// Android « HTTP Shortcuts » (Wake-on-LAN), ouvert par son lien http-shortcuts://<id>, saisi dans les réglages.
const $ = id => document.getElementById(id);
const get = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

let topic = get('pcl-topic'), wake = get('pcl-wake'), st = get('pcl-status'), cmd = get('pcl-cmd'), es = null;

function ago(ms) {
  const m = Math.round(ms / 60e3);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`;
}
// Commandes lues sur le canal : « on » = allumer, « arret » (interrupteur) ou « off » (veille) = PC qui s'arrête
const parseCmd = s => {
  s = String(s || '').trim().toLowerCase();
  if (/^(on|allume|reveil|réveil|start)$/.test(s)) return 'on';
  if (/^(off|veille|eteins|éteins|stop|arret|arrêt|shutdown)$/.test(s)) return 'off';
  return null;
};
// État publié par le PC : forme attendue, daté, et pas dans le futur (5 min de marge d'horloge)
const validStatus = s => !!s && typeof s === 'object' && typeof s.awake === 'boolean' && typeof s.at === 'string'
  && Number.isFinite(Date.parse(s.at)) && Date.parse(s.at) < Date.now() + 5 * 60e3;
if (st && !validStatus(st)) st = null;
const isAwake = () => !!(st && st.awake && Date.now() - Date.parse(st.at) < ALIVE_MS);

function render() {
  const now = Date.now(), at = st ? Date.parse(st.at) : 0;
  const awake = isAwake();
  // Demande en attente : envoyée après le dernier état publié, pas encore visible, et récente
  // (si le PC ne répond pas en 5 min, l'interrupteur revient à l'état réel).
  const pending = !!(cmd && cmd.time > at && now - cmd.time < PENDING_MS && (cmd.c === 'on') !== awake);
  // L'interrupteur montre si le PC est réellement allumé (à distance ou à la main),
  // ou la demande en attente tant que le PC ne l'a pas prise en compte.
  const want = pending ? cmd.c : (awake ? 'on' : 'off');
  const stale = !!(st && st.awake && !awake);
  let title, sub;
  if (pending && want === 'on') { title = 'Allumage…'; sub = "Le PC démarre, une à deux minutes."; }
  else if (pending) { title = 'Arrêt…'; sub = "Le PC s'éteint."; }
  else if (!st) { title = 'État inconnu'; sub = "Allumez-le avec l'interrupteur."; }
  else if (awake) { title = 'Allumé'; sub = st.mode === 'on' ? 'Prêt à être piloté à distance.' : 'Allumé sur place.'; }
  else if (st.power === 'restart' && now - at < 10 * 60e3) { title = 'Redémarrage…'; sub = 'Retour dans une à deux minutes.'; }
  else if (st.power === 'restart') { title = 'Pas de nouvelles'; sub = `Redémarrage lancé ${ago(now - at)}, sans retour.`; }
  else if (st.power === 'shutdown' || st.power === 'ended') { title = 'Éteint'; sub = "Rallumez-le avec l'interrupteur."; }
  else if (stale) { title = 'Pas de nouvelles'; sub = `Dernier signe de vie ${ago(now - at)}.`; }
  else { title = 'En veille'; sub = "Réveillez-le avec l'interrupteur."; }

  $('state').textContent = title; $('sub').textContent = sub;
  const sw = $('sw');
  sw.setAttribute('aria-checked', want === 'on');
  sw.classList.toggle('pending', pending);
  $('refresh').hidden = !awake;

  const on = !!(awake && st.claude), c = $('claude');
  c.textContent = !st ? '—' : on ? 'actif' : awake ? 'arrêté' : 'indisponible';
  c.className = on ? 'ok-t' : '';
  $('claudeDot').classList.toggle('on', on);
  document.querySelectorAll('[data-p]').forEach(b => b.disabled = !awake);
  $('seen').textContent = st ? ago(now - at) : '—';
}

function setNet(s) {
  $('net').className = 'net ' + (s === true ? 'ok' : s === false ? 'ko' : '');
  $('netTxt').textContent = s === true ? 'Connecté' : s === false ? 'Hors ligne' : 'Connexion…';
}
function connect() {
  if (es) es.close();
  setNet(null);
  es = new EventSource(`${SRV}/${encodeURIComponent(topic)},${encodeURIComponent(topic + '-etat')}/sse?since=12h`);
  es.onopen = () => setNet(true);
  es.onerror = () => setNet(false);
  es.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.event !== 'message') return;
    if (m.topic === topic + '-etat') {
      try { const s = JSON.parse(m.message); if (validStatus(s) && (!st || Date.parse(s.at) >= Date.parse(st.at))) { st = s; put('pcl-status', st); } } catch {}
    } else if (!m.title) {
      const c = parseCmd(m.message), t = m.time * 1000;
      if (c && (!cmd || t > cmd.time + 5000)) { cmd = { c, time: t }; put('pcl-cmd', cmd); }
    }
    render();
  };
}
async function send(body) {
  const r = await fetch(`${SRV}/${encodeURIComponent(topic)}`, { method: 'POST', body });
  if (!r.ok) throw new Error(r.status);
}
let tt;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 2800); }

// Interrupteur : OFF = arrêt complet du PC (avec confirmation), ON = Wake-on-LAN via HTTP Shortcuts
$('sw').addEventListener('click', () => {
  if (navigator.vibrate) navigator.vibrate(15);
  if ($('sw').getAttribute('aria-checked') === 'true') { ask('shutdown'); return; }
  if (!wake) { toast("Ajoutez d'abord le lien d'allumage dans Réglages."); return; }
  cmd = { c: 'on', time: Date.now() }; put('pcl-cmd', cmd); render();
  // « on » sur le canal : si le PC est déjà réveillé mais en mode off, il passe en mode on et lance Claude
  send('on').catch(() => {});
  location.href = wake;
});
$('refresh').addEventListener('click', async () => {
  try { await send('status'); toast('État demandé au PC'); } catch { toast("Échec de l'envoi."); }
});
// Arrêt (interrupteur), redémarrage, mise en veille : confirmation dans une feuille
const POWER = {
  shutdown: { cmd: 'arret', c: 'off', btn: 'Éteindre', ok: 'Arrêt demandé',
    txt: "Éteindre le PC ? Les applications seront fermées sans enregistrer." },
  restart: { cmd: 'redemarrage', btn: 'Redémarrer', ok: 'Redémarrage demandé',
    txt: 'Redémarrer le PC ? Les applications seront fermées sans enregistrer.' },
  sleep: { cmd: 'off', c: 'off', btn: 'Mettre en veille', ok: 'Mise en veille demandée',
    txt: "Mettre le PC en veille ? Les applications restent ouvertes." }
};
let powerAsk = null;
function ask(k) {
  powerAsk = k;
  const p = POWER[k];
  $('cTxt').textContent = p.txt + (isAwake() ? '' : " Le PC ne semble pas allumé : il ne recevra pas la demande.");
  $('cYes').textContent = p.btn;
  $('sheet').hidden = false;
}
const closeSheet = () => { $('sheet').hidden = true; powerAsk = null; };
document.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => ask(b.dataset.p)));
$('cNo').addEventListener('click', closeSheet);
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });
$('cYes').addEventListener('click', async () => {
  const p = POWER[powerAsk]; if (!p) return;
  closeSheet();
  const prev = cmd;
  if (p.c) { cmd = { c: p.c, time: Date.now() }; put('pcl-cmd', cmd); render(); }
  try { await send(p.cmd); toast(p.ok); }
  catch { cmd = prev; put('pcl-cmd', cmd); render(); toast("Échec de l'envoi. Vérifiez la connexion."); }
});
$('reset').addEventListener('click', () => { $('topicIn').value = topic || ''; $('wakeIn').value = wake || ''; $('setup').hidden = false; $('app').hidden = true; $('net').hidden = true; $('refresh').hidden = true; $('reset').hidden = true; });
$('setupForm').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('topicIn').value.trim();
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(v)) { toast('Nom de canal invalide'); return; }
  const w = $('wakeIn').value.trim();
  if (w && !/^http-shortcuts:\/\/\S+$/.test(w)) { toast("Le lien d'allumage doit commencer par http-shortcuts://"); return; }
  wake = w || null; put('pcl-wake', wake);
  if (v !== topic) { st = null; cmd = null; put('pcl-status', null); put('pcl-cmd', null); }
  topic = v; put('pcl-topic', topic); start();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && topic) { connect(); render(); } });
setInterval(render, 30e3);

function start() {
  $('setup').hidden = !!topic; $('app').hidden = !topic; $('net').hidden = !topic; $('reset').hidden = !topic;
  if (topic) { render(); connect(); }
}
start();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
