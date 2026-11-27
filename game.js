const timeout = 90_000;
const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const roomLifetime = 7_200_000;

function roomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), x => codeAlphabet[x % 32]).join('');
}

function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

function reject(message, status = 400) {
  return json({ error: message }, status);
}

async function enterRoom(db, input, code, now) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 22 || /[\p{C}]/u.test(name)) return reject('Digite um apelido de até 22 caracteres.');
  const id = crypto.randomUUID();
  if (input.action === 'create') {
    await db.prepare('DELETE FROM rooms WHERE touched < ?').bind(now - roomLifetime).run();
    const insert = db.prepare("INSERT OR IGNORE INTO rooms (code, host, phase, touched) VALUES (?, ?, 'lobby', ?)");
    let created = false;
    for (let retry = 0; retry < 5 && !created; retry++) {
      code = roomCode();
      created = Boolean((await insert.bind(code, id, now).run()).meta.changes);
    }
    if (!created) return reject('Tente criar a sala novamente.', 503);
  }
  const room = await db.prepare('SELECT phase, touched FROM rooms WHERE code = ?').bind(code).first();
  if (!room || room.touched < now - roomLifetime) return reject('Sala não encontrada.', 404);
  if (room.phase !== 'lobby') return reject('A partida já começou.', 409);
  await db.prepare('DELETE FROM players WHERE code = ? AND seen < ? AND id <> (SELECT host FROM rooms WHERE code = ?) AND EXISTS (SELECT 1 FROM rooms WHERE code = ? AND phase = ?)').bind(code, now - timeout, code, code, 'lobby').run();
  const inserted = await db.prepare(
    'INSERT INTO players (id, code, name, seat, x, y, seen, moved) ' +
    'SELECT ?, ?, ?, seats.seat, 410 + (seats.seat % 5) * 45, 246 + (seats.seat / 5) * 30, ?, ? ' +
    'FROM (WITH RECURSIVE numbers(seat) AS (SELECT 0 UNION ALL SELECT seat + 1 FROM numbers WHERE seat < ?) SELECT seat FROM numbers) seats ' +
    "WHERE EXISTS (SELECT 1 FROM rooms WHERE code = ? AND phase = 'lobby') " +
    'AND NOT EXISTS (SELECT 1 FROM players WHERE code = ? AND seat = seats.seat) ' +
    'ORDER BY seats.seat LIMIT 1'
  ).bind(id, code, name, now, now, capacity - 1, code, code).run();
  if (!inserted.meta.changes) return reject('Sala cheia ou partida em andamento.', 409);
  return json({ code, token: id });
}

async function loadPlayers(db, code) {
  const result = await db.prepare('SELECT id, name, seat, x, y, seen, moved, epoch, jump FROM players WHERE code = ? ORDER BY seat').bind(code).all();
  return result.results;
}

function roomView(room, actor, roster, match, now) {
  const host = actor.id === room.host;
  const member = match?.members.find(m => m.seat === actor.seat);
  const state = { code: room.code, phase: room.phase, host, capacity, now };
  if (!match || !member) {
    state.players = roster.map(p => ({ name: p.name, seat: p.seat, me: p.id === actor.id, host: p.id === room.host, online: p.seen >= now - 5000 }));
    return state;
  }
  state.me = { seat: member.seat, alive: member.alive, role: member.role };
  state.me.retired = member.retired;
  state.players = match.members.map(m => ({
    seat: m.seat, name: m.name, me: m.seat === member.seat, alive: m.alive,
    role: match.phase === 'finished' || (m.role === 'impostor' && member.role === 'impostor') ? m.role : undefined
  }));
  state.progress = taskCounts(match);
  state.result = match.resultUntil > now ? match.result : undefined;
  if (match.phase === 'finished') {
    state.winner = match.winner;
    return state;
  }
  if (match.phase === 'meeting') {
    state.meeting = {
      title: match.meeting.title, discussUntil: match.meeting.discussUntil, ends: match.meeting.ends,
      voted: Object.hasOwn(match.meeting.votes, member.seat), count: Object.keys(match.meeting.votes).length
    };
    return state;
  }
  const myPosition = playerPosition(actor, match, member);
  const radius = !member.alive ? 265 : member.role === 'impostor' ? 220 : match.sabotage?.type === 'light' ? 56 : 150;
  const visible = point => distance(myPosition, point) <= radius && (!member.alive || lineOfSight(myPosition, point));
  state.epoch = match.epoch;
  state.vision = radius;
  state.actors = [];
  state.actions = [];
  state.tasks = member.tasks.map(t => ({ id: t.id, done: t.done }));
  if (member.vent) {
    state.actors.push({ seat: member.seat, name: member.name, me: true, alive: true, x: myPosition.x, y: myPosition.y });
    state.inVent = true;
    state.actions.push(
      { type: 'vent-travel', label: 'Ir pelo duto · ' + vents.find(v => v.id === myPosition.to).name },
      { type: 'vent-exit', label: 'Sair do duto' }
    );
    return state;
  }
  for (const p of roster) {
    const other = match.members.find(m => m.seat === p.seat);
    const self = p.seat === member.seat;
    if (!other || (!self && (other.vent || p.seen < now - 5000 || (member.alive && !other.alive)))) continue;
    const point = playerPosition(p, match, other);
    if (!self && !visible(point)) continue;
    state.actors.push({ seat: p.seat, name: p.name, me: self, alive: other.alive, ...point });
    if (member.role === 'impostor' && member.alive && other.role === 'crew' && other.alive && now >= member.killReady && nearby(myPosition, point)) {
      state.actions.push({ type: 'kill', target: p.seat, label: 'Eliminar ' + p.name });
    }
  }
  state.bodies = match.bodies.filter(visible);
  if (member.alive) {
    for (const body of state.bodies.filter(b => nearby(myPosition, b))) {
      state.actions.push({ type: 'report', target: body.seat, label: 'Denunciar corpo' });
    }
    if (member.emergency && !match.sabotage && nearby(myPosition, meetingPoint)) {
      state.actions.push({ type: 'meeting', label: 'Convocar reunião' });
    }
  }
  if (member.retired) return state;
  if (member.role === 'impostor' && member.alive) {
    for (const vent of vents.filter(v => nearby(myPosition, v))) state.actions.push({ type: 'vent-enter', target: vent.id, label: 'Entrar no duto' });
  }
  for (const task of member.tasks.filter(t => !t.done)) {
    const station = stations.find(s => s.id === task.id);
    if (nearby(myPosition, station)) {
      state.actions.push({ type: 'task', target: task.id, label: station.name, ...taskText[task.id], sequence: task.sequence, order: task.choices });
    }
  }
  if (match.sabotage) {
    const active = panels.filter(p => match.sabotage.type === 'light' ? p.id === 'light' : p.id.startsWith('pressure-'));
    state.sabotage = { type: match.sabotage.type, deadline: match.sabotage.deadline, targets: active.map(p => ({ id: p.id, done: Object.hasOwn(match.sabotage.repairs, p.id) })) };
    if (member.alive) {
      for (const panel of active.filter(p => !Object.hasOwn(match.sabotage.repairs, p.id) && nearby(myPosition, p))) {
        state.actions.push({ type: 'repair', target: panel.id, label: panel.name });
      }
    }
  } else if (member.role === 'impostor' && now >= match.nextSabotage) {
    state.actions.push({ type: 'sabotage', target: 'light', label: 'Sabotar luzes' }, { type: 'sabotage', target: 'pressure', label: 'Sabotar pressão' });
  }
  if (member.role === 'impostor' && member.alive) state.killReady = member.killReady;
  return state;
}

async function api(request, db) {
  if (request.method !== 'POST') return reject('Método inválido.', 405);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return reject('Origem inválida.', 403);
  let input;
  try {
    const body = await request.text();
    if (body.length > 2048) return reject('Pedido muito longo.', 413);
    input = JSON.parse(body);
  } catch {
    return reject('Pedido inválido.');
  }
  if (!input || typeof input !== 'object') return reject('Pedido inválido.');
  const { action, token } = input;
  const code = typeof input.code === 'string' ? input.code.toUpperCase() : '';
  if (action === 'create') return enterRoom(db, input, '', Date.now());
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return reject('Confira o código de seis caracteres.');
  if (action === 'join') return enterRoom(db, input, code, Date.now());
  if (typeof token !== 'string' || token.length !== 36) return reject('Sessão inválida.', 401);

  for (let attempt = 0; attempt < 6; attempt++) {
    const now = Date.now();
    const room = await db.prepare('SELECT code, host, phase, touched, revision, match FROM rooms WHERE code = ?').bind(code).first();
    if (!room || room.touched < now - roomLifetime) return reject('Sessão encerrada.', 401);
    const roster = await loadPlayers(db, code);
    const actor = roster.find(p => p.id === token);
    if (!actor) return reject('Sessão encerrada.', 401);
    let match = room.match ? JSON.parse(room.match) : null;
    let changed = match && tick(match, now);
    if (match?.phase === 'playing' && !changed) {
      for (const member of match.members) {
        if (member.retired || roster.some(p => p.seat === member.seat && (p.id === token || p.seen >= now - timeout))) continue;
        member.alive = false;
        member.retired = true;
        delete member.vent;
        for (const task of member.tasks) task.done = true;
        changed = true;
      }
      if (changed) checkWinner(match, now);
    }
    let error;
    if (action === 'start' || action === 'reset') {
      if (room.host !== token) return reject('Apenas o anfitrião pode fazer isso.', 403);
      if (action === 'start') {
        if (room.phase !== 'lobby') return reject('A partida já começou.', 409);
        const ready = roster.filter(p => p.seen >= now - 5000 || p.id === token);
        if (ready.length < 4) return reject('São necessários quatro jogadores conectados para começar.');
        match = newMatch(ready, now, room.revision);
      } else {
        if (match?.phase !== 'finished') return reject('A rodada ainda está em andamento.');
        match = null;
      }
      changed = true;
    } else if (action !== 'sync') {
      if (!match) return reject('A partida ainda não começou.');
      error = act(match, actor, roster, input, now, room.host === token);
      changed = changed || !error;
    }

    if (changed) {
      const phase = match?.phase ?? 'lobby';
      const saved = await db.prepare('UPDATE rooms SET match = ?, phase = ?, revision = revision + 1, touched = ? WHERE code = ? AND revision = ?')
        .bind(match ? JSON.stringify(match) : null, phase, now, code, room.revision).run();
      if (!saved.meta.changes) continue;
      room.phase = phase;
    }
    if (error) return reject(error);

    const member = match?.members.find(m => m.seat === actor.seat);
    const dx = Math.sign(Number(input.dx) || 0);
    const dy = Math.sign(Number(input.dy) || 0);
    const moving = action === 'sync' && room.phase === 'playing' && member && !member.vent && (dx || dy);
    if (moving) {
      const point = playerPosition(actor, match, member);
      const elapsed = Math.max(0, Math.min((now - actor.moved) / 1000, 0.3));
      const next = advance(point.x, point.y, dx, dy, elapsed, !member.alive);
      const wrote = await db.prepare(
        'UPDATE players SET x = ?, y = ?, seen = ?, moved = ?, epoch = ?, jump = ? WHERE id = ? AND moved = ? ' +
        "AND EXISTS (SELECT 1 FROM rooms WHERE code = ? AND phase = 'playing' AND json_extract(match, '$.epoch') = ?)"
      ).bind(next.x, next.y, now, now, match.epoch, member.jump?.id ?? null, token, actor.moved, code, match.epoch).run();
      if (wrote.meta.changes) Object.assign(actor, next, { seen: now, moved: now, epoch: match.epoch, jump: member.jump?.id ?? null });
    } else if (now - actor.seen >= 1000) {
      await db.prepare('UPDATE players SET seen = ?, moved = ? WHERE id = ? AND moved = ?').bind(now, now, token, actor.moved).run();
      actor.seen = now;
    }
    if (now - room.touched >= 60_000) {
      await db.prepare('UPDATE rooms SET touched = ? WHERE code = ? AND touched < ?').bind(now, code, now - 60_000).run();
    }
    return json(roomView(room, actor, roster, match, now));
  }
  return reject('A sala está ocupada. Tente novamente.', 409);
}

