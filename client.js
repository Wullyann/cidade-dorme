const palette = ['#60ddbb','#f08c79','#f1cb73','#83abf5','#bda4ee','#f5a6d0','#acd974','#75ccec','#f09754','#dcdeee','#e8a5a0','#67c2a9','#d3486a','#c89a4e','#7c7cfc','#f3edbb','#9ac491','#53a3b7','#ff7d50','#e2a6ff','#ac92a5','#72df7e','#e19be0','#7aa7a7'];
const el = id => document.getElementById(id);
const ctx = el('map').getContext('2d');
const keys = new Set();
const storageKey = 'auriga-session';
const actors = new Map();
let session, state, task;
let sending = false;
let queued;
let noticeUntil = 0;
let lastPhase;
let rosterKey, panelKey, operationKey, taskKey;
try { session = JSON.parse(sessionStorage.getItem(storageKey)); } catch {}
const invited = new URLSearchParams(location.search).get('s');
if (invited && /^[A-Z2-9]{6}$/i.test(invited)) el('code').value = invited;

function changeText(id, value) {
  if (el(id).textContent !== value) el(id).textContent = value;
}

function status(message, hold = 0) {
  changeText('message', message);
  noticeUntil = Date.now() + hold;
}

async function send(action, data) {
  const response = await fetch('/api', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...session, ...data, action }), signal: AbortSignal.timeout(5000)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'Falha na conexão.'), { status: response.status });
  return result;
}

function leave() {
  session = state = task = queued = undefined;
  sessionStorage.removeItem(storageKey);
  actors.clear();
  keys.clear();
  el('panel').hidden = true;
  renderPanel();
  status('');
}

async function enter(action) {
  if (sending || session) return;
  sending = true;
  el('create').disabled = el('join').disabled = true;
  status('Conectando…');
  try {
    session = await send(action, { name: el('name').value, code: el('code').value.trim() });
    sessionStorage.setItem(storageKey, JSON.stringify(session));
    renderPanel();
  } catch (error) {
    status(error.message, 6000);
  } finally {
    el('create').disabled = el('join').disabled = false;
    sending = false;
    if (session) exchange('sync');
  }
}

function command(action, payload) {
  if (queued || !session) return;
  queued = { action, payload };
  if (!sending) exchange('sync');
}

async function exchange(action, data) {
  if (!session || sending) return;
  if (queued && action === 'sync') {
    ({ action, payload: data } = queued);
    queued = undefined;
  }
  sending = true;
  const active = session;
  const held = (...names) => names.some(key => keys.has(key));
  const dx = !task ? Number(held('d', 'arrowright')) - Number(held('a', 'arrowleft')) : 0;
  const dy = !task ? Number(held('s', 'arrowdown')) - Number(held('w', 'arrowup')) : 0;
  try {
    const incoming = await send(action, { dx, dy, ...data });
    if (active !== session) return;
    if (state?.epoch !== incoming.epoch || state?.inVent || incoming.inVent) actors.clear();
    state = incoming;
    if (state.phase !== 'playing' || action === 'task') task = undefined;
    const seats = new Set();
    for (const actor of state.actors ?? []) {
      seats.add(actor.seat);
      const previous = actors.get(actor.seat);
      actors.set(actor.seat, { ...actor, px: previous?.px ?? actor.x, py: previous?.py ?? actor.y });
    }
    for (const seat of actors.keys()) if (!seats.has(seat)) actors.delete(seat);
    if (Date.now() >= noticeUntil || action !== 'sync') status('');
    renderPanel();
  } catch (error) {
    if (active !== session) return;
    if (error.status === 401) leave();
    if (action === 'task' && task) {
      task.answer.length = 0;
      task.error = error.message;
      renderPanel();
    } else status(error.status ? error.message : 'Conexão interrompida. Tentando reconectar…', 5500);
  } finally {
    sending = false;
    if (queued) exchange('sync');
  }
}

function button(label, click, style = 'small-button', disabled = false) {
  const control = document.createElement('button');
  control.textContent = label;
  control.className = style;
  control.type = 'button';
  control.disabled = disabled;
  control.addEventListener('click', click);
  return control;
}

function playerList(players) {
  const signature = JSON.stringify(players);
  if (signature === rosterKey) return;
  rosterKey = signature;
  el('players').replaceChildren(...players.map(player => {
    const item = document.createElement('li');
    item.classList.toggle('offline', player.online === false || player.alive === false);
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = palette[player.seat % palette.length];
    const label = document.createElement('small');
    label.textContent = [
      player.me && 'você', player.host && 'anfitrião', player.online === false && 'ausente',
      player.alive === false && 'fora', player.role === 'impostor' && 'infiltrado'
    ].filter(Boolean).join(' · ');
    item.append(dot, document.createTextNode(player.name), label);
    return item;
  }));
}

function openTask(puzzle) {
  keys.clear();
  task = { ...puzzle, answer: [], error: '' };
  renderPanel();
  el('panelActions').querySelector('button')?.focus();
}

function renderOverlay() {
  const active = Boolean(task || state?.meeting || state?.winner);
  el('panel').hidden = !active;
  if (!active) {
    panelKey = undefined;
    return;
  }
  let signature;
  let actions = [];
  let title, lead, clock = '', feedback = '';
  if (state.meeting) {
    const meeting = state.meeting;
    const voting = state.now >= meeting.discussUntil;
    const seconds = Math.max(0, Math.ceil(((voting ? meeting.ends : meeting.discussUntil) - state.now) / 1000));
    title = meeting.title;
    lead = voting ? 'Vote em um jogador vivo ou pule.' : 'Conversem em voz alta e digam onde estavam.';
    clock = (voting ? 'Votação' : 'Discussão') + ' · ' + seconds + ' s';
    feedback = meeting.voted ? 'Seu voto foi registrado.' : voting && !state.me?.alive ? 'Fantasmas acompanham a votação.' : '';
    if (voting) clock += ' · ' + meeting.count + ' voto(s)';
    const canVote = voting && state.me?.alive && !meeting.voted;
    signature = JSON.stringify(['meeting', voting, state.host, canVote, state.players]);
    if (canVote) {
      actions = state.players.filter(p => p.alive).map(p => button(p.name + (p.me ? ' (você)' : ''), () => command('vote', { target: p.seat })));
      actions.push(button('Pular voto', () => command('vote', { target: 'skip' })));
    } else if (!voting && state.host) actions.push(button('Abrir votação agora', () => command('advance')));
  } else if (state.winner) {
    title = 'Fim da rodada';
    lead = state.winner;
    clock = state.result ?? '';
    signature = JSON.stringify(['result', state.host, state.winner]);
    if (state.host) actions = [button('Voltar à sala', () => command('reset'), 'primary')];
  } else if (task) {
    title = task.label;
    lead = task.prompt;
    clock = 'Ordem: ' + task.sequence.map(index => task.choices[index]).join(' → ');
    feedback = task.error || ('Selecionados: ' + (task.answer.map(index => task.choices[index]).join(' → ') || 'nenhum'));
    signature = JSON.stringify([task.target, task.answer]);
    for (const index of task.order) {
      actions.push(button(task.choices[index], () => {
        const lastFocus = task.order.indexOf(index);
        task.error = '';
        task.answer.push(index);
        if (task.answer.length === 3) command('task', { target: task.target, answer: task.answer.slice() });
        renderPanel();
        const controls = [...el('panelActions').querySelectorAll('button')];
        (controls.slice(lastFocus + 1).find(item => !item.disabled) ?? controls.find(item => !item.disabled))?.focus();
      }, 'small-button', task.answer.includes(index) || task.answer.length === 3));
    }
    actions.push(button('Fechar', () => { task = undefined; renderPanel(); }));
  }
  changeText('panelTitle', title);
  changeText('panelLead', lead);
  changeText('panelClock', clock);
  changeText('panelFeedback', feedback);
  if (signature !== panelKey) {
    panelKey = signature;
    el('panelActions').replaceChildren(...actions);
  }
}

function renderPanel() {
  el('entry').hidden = Boolean(session);
  el('session').hidden = !session;
  changeText('roomCode', session?.code ?? '');
  const phase = state?.phase;
  if (lastPhase !== phase) {
    lastPhase = phase;
    keys.clear();
  }
  changeText('phase', ({ playing: 'Rodada em andamento', meeting: 'Reunião', finished: 'Fim de rodada' })[phase] ?? (session ? 'Sala de espera' : 'Prévia do mapa'));
  const players = state?.players ?? [];
  const count = players.filter(p => p.online !== false).length;
  changeText('roomCount', state ? count + ' / ' + state.capacity : '');
  el('players').hidden = phase === 'playing';
  if (phase !== 'playing') playerList(players);
  el('start').hidden = !state?.host || phase !== 'lobby';
  el('start').disabled = count < 4;
  el('leave').hidden = phase === 'playing' || phase === 'meeting';
  el('brief').hidden = phase !== 'playing' || !state?.me;
  if (state?.me && phase === 'playing') {
    const impostor = state.me.role === 'impostor';
    changeText('role', (state.me.alive ? '' : 'Fantasma · ') + (impostor ? 'Infiltrado' : 'Tripulação'));
    el('role').className = 'role ' + (!state.me.alive ? 'ghost' : impostor ? 'enemy' : '');
    const team = players.filter(p => !p.me && p.role === 'impostor').map(p => p.name);
    const objective = impostor
      ? (team.length ? 'Aliados: ' + team.join(', ') + '. ' : '') + (state.me.alive ? 'Isole jogadores e esconda seu papel.' : 'Você ainda pode sabotar.')
      : state.me.alive ? 'Conclua tarefas e descubra os infiltrados.' : 'Atravesse paredes e termine suas tarefas.';
    changeText('objective', state.me.retired ? 'Você pode acompanhar até a próxima partida.' : state.inVent ? 'Você está escondido em um duto.' : objective);
    changeText('taskCount', 'Progresso da equipe · ' + state.progress.done + '/' + state.progress.total);
    el('progress').max = state.progress.total;
    el('progress').value = state.progress.done;
    const signature = JSON.stringify(state.tasks);
    if (signature !== taskKey) {
      taskKey = signature;
      el('tasks').replaceChildren(...state.tasks.map(task => {
        const item = document.createElement('li');
        item.classList.toggle('done', task.done);
        item.textContent = stations.find(s => s.id === task.id).name;
        return item;
      }));
    }
    const hazard = state.sabotage;
    const pressure = hazard?.type === 'pressure';
    const seconds = Math.max(0, Math.ceil(((hazard?.deadline ?? 0) - state.now) / 1000));
    changeText('hazard', pressure ? 'Pressão crítica · ' + seconds + ' s · ' + hazard.targets.filter(p => p.done).length + '/2 painéis' : hazard ? 'Luzes sabotadas · Oficina' : '');
    const cooldown = Math.max(0, Math.ceil(((state.killReady ?? 0) - state.now) / 1000));
    changeText('event', state.result ?? (cooldown ? 'Ataque recarrega em ' + cooldown + ' s.' : ''));
    const operations = JSON.stringify(state.actions);
    if (operations !== operationKey) {
      operationKey = operations;
      el('operations').replaceChildren(...state.actions.map(op => button(op.label, () => {
        if (op.type === 'task') openTask(op);
        else command(op.type, { target: op.target });
      }, op.type === 'kill' || op.type === 'sabotage' ? 'small-button action-danger' : 'small-button')));
    }
  }
  if (!state?.me || phase !== 'playing') {
    operationKey = undefined;
    taskKey = undefined;
  }
  renderOverlay();
}

const backdrop = document.createElement('canvas');
backdrop.width = 1000;
backdrop.height = 600;
const g = backdrop.getContext('2d');
g.fillStyle = '#09131e';
g.fillRect(0, 0, 1000, 600);
for (let i = 0; i < 150; i++) {
  g.fillStyle = i % 9 === 0 ? '#67889d' : '#253948';
  g.fillRect((53 + i * 197.31) % 1000, (47 + i * 91.71) % 600, i % 9 === 0 ? 2 : 1, 1);
}
for (const { x, y, w, h } of floor) {
  g.fillStyle = '#122633';
  g.fillRect(x - 8, y - 8, w + 16, h + 16);
  g.fillStyle = '#4d6676';
  g.fillRect(x - 4, y - 4, w + 8, h + 8);
}
for (const { x, y, w, h, color } of [...rooms, ...corridors]) {
  g.fillStyle = color ?? '#2c4250';
  g.fillRect(x, y, w, h);
  g.strokeStyle = '#ffffff12';
  for (let gx = x + 10; gx < x + w; gx += 18) {
    g.beginPath(); g.moveTo(gx, y); g.lineTo(gx, y + h); g.stroke();
  }
  for (let gy = y + 10; gy < y + h; gy += 18) {
    g.beginPath(); g.moveTo(x, gy); g.lineTo(x + w, gy); g.stroke();
  }
}
for (const { x, y, w, name } of rooms) {
  g.fillStyle = '#0e202bcc';
  g.beginPath(); g.roundRect(x + w / 2 - 85, y + 8, 170, 33, 6); g.fill();
  g.textAlign = 'center';
  g.font = '700 17px system-ui';
  g.fillStyle = '#e3f0f4';
  g.fillText(name, x + w / 2, y + 30);
}

function marker(point, color, fill = '#102331') {
  ctx.fillStyle = fill;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(point.x - 13, point.y - 13, 26, 26, 6); ctx.fill(); ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.font = '700 17px system-ui';
  ctx.fillText(point.symbol, point.x, point.y + 6);
}

function draw(now = 0) {
  ctx.drawImage(backdrop, 0, 0);
  const me = state?.me && actors.get(state.me.seat);
  for (const actor of actors.values()) {
    actor.px += (actor.x - actor.px) * 0.23;
    actor.py += (actor.y - actor.py) * 0.23;
  }
  if (me && state.vision) {
    const shadow = ctx.createRadialGradient(me.px, me.py, Math.max(1, state.vision - 35), me.px, me.py, state.vision + 40);
    shadow.addColorStop(0, '#040b1400');
    shadow.addColorStop(1, '#040b14b8');
    ctx.fillStyle = shadow;
    ctx.fillRect(0, 0, 1000, 600);
  }
  for (const station of stations) {
    const myTask = state?.tasks?.find(t => t.id === station.id && !t.done);
    marker(station, myTask ? '#83f0cf' : '#718c9b');
  }
  marker(meetingPoint, '#eac06c');
  for (const vent of vents) marker(vent, state?.me?.role === 'impostor' ? '#baacf7' : '#566b7b');
  for (const target of state?.sabotage?.targets ?? []) {
    const panel = panels.find(p => p.id === target.id);
    marker(panel, target.done ? '#6dd4ac' : '#ffc08a', '#422731');
  }
  for (const body of state?.bodies ?? []) {
    ctx.fillStyle = '#14212b';
    ctx.strokeStyle = palette[body.seat % palette.length];
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(body.x, body.y, 13, 7, 0.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff0e6';
    ctx.fillRect(body.x - 3, body.y - 2, 6, 4);
  }
  for (const actor of actors.values()) {
    const { px: x, py: y } = actor;
    const moving = Math.hypot(actor.x - x, actor.y - y) > 1;
    const stride = moving && actor.alive ? Math.sin(now / 70) * 3 : 0;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = actor.alive ? 1 : 0.55;
    ctx.fillStyle = '#031420ad';
    ctx.beginPath(); ctx.ellipse(0, 9, 13, 7, 0, 0, Math.PI * 2); ctx.fill();
    const color = palette[actor.seat % palette.length];
    ctx.fillStyle = color;
    if (actor.alive) {
      ctx.fillRect(-8 + stride, 7, 6, 6);
      ctx.fillRect(2 - stride, 7, 6, 6);
    }
    ctx.beginPath(); ctx.roundRect(-11, -13 + Math.abs(stride) * 0.25, 22, 24, actor.alive ? 5 : 10); ctx.fill();
    ctx.strokeStyle = actor.me ? '#ffffff' : '#081620';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#18384a';
    ctx.beginPath(); ctx.roundRect(-8, -9, 16, 9, 3); ctx.fill();
    ctx.fillStyle = '#cde8f1';
    ctx.fillRect(-5, -7, 10, 2);
    ctx.textAlign = 'center';
    ctx.font = '600 13px system-ui';
    ctx.strokeStyle = '#07111a';
    ctx.lineWidth = 3;
    ctx.strokeText(actor.name, 0, 26);
    ctx.fillStyle = '#f1f8fc';
    ctx.fillText(actor.name, 0, 26);
    ctx.restore();
  }
  requestAnimationFrame(draw);
}

const movementKeys = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);
function onKey(event) {
  const key = event.key.toLowerCase();
  if (event.type === 'keyup') {
    keys.delete(key);
    return;
  }
  if (key === 'escape' && task) {
    task = undefined;
    renderPanel();
    return;
  }
  if (state?.phase !== 'playing' || task || event.target instanceof HTMLInputElement || !movementKeys.has(key)) return;
  event.preventDefault();
  keys.add(key);
}

window.addEventListener('keydown', onKey);
window.addEventListener('keyup', onKey);
window.addEventListener('blur', () => keys.clear());
el('joinForm').addEventListener('submit', event => { event.preventDefault(); enter('join'); });
el('create').addEventListener('click', () => enter('create'));
el('leave').addEventListener('click', leave);
el('start').addEventListener('click', () => command('start'));
renderPanel();
draw();
async function poll() {
  const start = performance.now();
  await exchange('sync');
  const interval = state?.phase === 'playing' ? 200 : state?.phase === 'meeting' ? 400 : 900;
  setTimeout(poll, Math.max(35, interval - (performance.now() - start)));
}
poll();

