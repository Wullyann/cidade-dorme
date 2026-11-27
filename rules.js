const taskText = {
  garden: { prompt: 'Associe cada sensor ao conector de mesmo símbolo.', choices: ['Triângulo', 'Círculo', 'Quadrado'] },
  radio: { prompt: 'Reconstrua a sequência da antena.', choices: ['Pulso curto', 'Pulso longo', 'Silêncio'] },
  shop: { prompt: 'Transfira a carga na ordem indicada pelo painel.', choices: ['Célula A', 'Célula B', 'Célula C'] },
  scope: { prompt: 'Ajuste os filtros da lente na ordem indicada.', choices: ['Filtro vermelho', 'Filtro verde', 'Filtro azul'] },
  archive: { prompt: 'Valide os registros na ordem indicada.', choices: ['Registro 1', 'Registro 2', 'Registro 3'] }
};
const discussionTime = 25_000;
const votingTime = 40_000;
const killDelay = 23_000;
const sabotageDelay = 30_000;
const reach = 48;

function shuffled(items) {
  const copy = [...items];
  const random = crypto.getRandomValues(new Uint32Array(copy.length));
  for (let i = copy.length - 1; i > 0; i--) {
    const j = random[i] % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function newMatch(roster, now, previousEpoch = 0) {
  const impostorCount = roster.length >= 15 ? 3 : roster.length >= 8 ? 2 : 1;
  const impostors = shuffled(roster).slice(0, impostorCount).map(p => p.seat);
  return {
    phase: 'playing', epoch: previousEpoch + 1, bodies: [], sabotage: null, nextSabotage: now + 16_000,
    members: roster.map(p => ({
      seat: p.seat, name: p.name, role: impostors.includes(p.seat) ? 'impostor' : 'crew',
      alive: true, emergency: true, killReady: now + 12_000,
      tasks: shuffled(stations).slice(0, 3).map(s => ({
        id: s.id, sequence: shuffled([0, 1, 2]), choices: shuffled([0, 1, 2]), done: false
      }))
    }))
  };
}

function playerPosition(row, match, member = match.members.find(m => m.seat === row.seat)) {
  if (member?.vent) return vents.find(v => v.id === member.vent);
  if (member?.jump && row.jump !== member.jump.id) return { x: member.jump.x, y: member.jump.y };
  return row.epoch === match.epoch ? { x: row.x, y: row.y } : spawn(row.seat);
}

function nearby(a, b) {
  return distance(a, b) <= reach && lineOfSight(a, b);
}

function taskCounts(match) {
  const tasks = match.members.filter(m => m.role === 'crew').flatMap(m => m.tasks);
  return { done: tasks.filter(t => t.done).length, total: tasks.length };
}

function checkWinner(match, now) {
  const alive = match.members.filter(m => m.alive);
  const enemies = alive.filter(m => m.role === 'impostor').length;
  const tasks = taskCounts(match);
  if (enemies === 0) match.winner = 'Todos os infiltrados foram ejetados.';
  else if (enemies >= alive.length - enemies) match.winner = 'Os infiltrados dominaram a estação.';
  else if (match.sabotage?.deadline && now >= match.sabotage.deadline) match.winner = 'A pressão da estação entrou em colapso.';
  else if (tasks.done === tasks.total) match.winner = 'A equipe concluiu todas as tarefas.';
  if (match.winner) {
    match.phase = 'finished';
    match.sabotage = null;
  }
}

function openMeeting(match, now, title) {
  match.phase = 'meeting';
  match.meeting = { title, discussUntil: now + discussionTime, ends: now + discussionTime + votingTime, votes: {} };
  match.bodies = [];
  if (match.sabotage?.type === 'pressure') match.sabotage = null;
}

function resolveMeeting(match, now) {
  const counts = new Map();
  for (const target of Object.values(match.meeting.votes)) counts.set(target, (counts.get(target) ?? 0) + 1);
  const rank = [...counts].sort((a, b) => b[1] - a[1]);
  const ejected = rank[0]?.[0] !== 'skip' && rank[0]?.[1] > (rank[1]?.[1] ?? 0)
    ? match.members.find(member => member.seat === rank[0][0]) : null;
  if (ejected) ejected.alive = false;
  match.result = ejected ? ejected.name + ' foi ejetado.' : 'Ninguém foi ejetado.';
  match.resultUntil = now + 9500;
  match.phase = 'playing';
  match.epoch++;
  match.nextSabotage = Math.max(match.nextSabotage, now + 7000);
  for (const member of match.members) {
    member.killReady = Math.max(member.killReady, now + 10_000);
    delete member.vent;
    delete member.jump;
  }
  delete match.meeting;
  checkWinner(match, now);
}

function tick(match, now) {
  if (match.phase === 'meeting' && now >= match.meeting.ends) {
    resolveMeeting(match, now);
    return true;
  }
  if (match.phase === 'playing' && match.sabotage?.deadline && now >= match.sabotage.deadline) {
    checkWinner(match, now);
    return true;
  }
  return false;
}

function act(match, actor, roster, input, now, isHost) {
  const member = match.members.find(m => m.seat === actor.seat);
  if (!member) return 'Você está aguardando a próxima partida.';
  if (member.retired) return 'Você poderá voltar a jogar na próxima partida.';
  if (match.phase === 'meeting') {
    if (input.action === 'advance' && isHost && now < match.meeting.discussUntil) {
      match.meeting.discussUntil = now;
      match.meeting.ends = now + votingTime;
      return;
    }
    if (input.action !== 'vote' || !member.alive || now < match.meeting.discussUntil) return 'A votação ainda não está disponível para você.';
    const target = input.target;
    if (target !== 'skip' && !match.members.some(m => m.seat === target && m.alive)) return 'Escolha um jogador vivo ou pule.';
    if (Object.hasOwn(match.meeting.votes, member.seat)) return 'Seu voto já foi registrado.';
    match.meeting.votes[member.seat] = target;
    if (Object.keys(match.meeting.votes).length === match.members.filter(m => m.alive).length) resolveMeeting(match, now);
    return;
  }
  if (match.phase !== 'playing') return 'A partida terminou.';
  const position = playerPosition(actor, match, member);
  if (member.vent) {
    if (input.action === 'vent-travel') {
      member.vent = position.to;
    } else if (input.action === 'vent-exit') {
      member.jump = { id: crypto.randomUUID(), x: position.x, y: position.y };
      delete member.vent;
    } else return 'Saia do duto para fazer isso.';
    return;
  }
  if (input.action === 'task') {
    const task = member.tasks.find(t => t.id === input.target && !t.done);
    const station = stations.find(s => s.id === input.target);
    if (!task || !station || !nearby(position, station)) return 'Aproxime-se do terminal da tarefa.';
    if (!Array.isArray(input.answer) || input.answer.length !== 3 || !task.sequence.every((v, i) => v === input.answer[i])) return 'Sequência incorreta. Tente novamente.';
    task.done = true;
  } else if (input.action === 'sabotage') {
    if (member.role !== 'impostor' || match.sabotage || now < match.nextSabotage) return 'Sabotagem indisponível.';
    if (input.target !== 'light' && input.target !== 'pressure') return 'Sabotagem inválida.';
    match.sabotage = { type: input.target, repairs: {}, deadline: input.target === 'pressure' ? now + 45_000 : null };
    match.nextSabotage = now + sabotageDelay;
  } else {
    if (!member.alive) return 'Essa ação exige um jogador vivo.';
    if (input.action === 'vent-enter') {
      const vent = vents.find(v => v.id === input.target);
      if (member.role !== 'impostor' || !vent || !nearby(position, vent)) return 'O duto está fora de alcance ou indisponível.';
      member.vent = vent.id;
    } else if (input.action === 'kill') {
      const victim = match.members.find(m => m.seat === input.target && m.alive && m.role === 'crew');
      const victimRow = victim && roster.find(p => p.seat === victim.seat && p.seen >= now - 5000);
      if (member.role !== 'impostor' || now < member.killReady || !victimRow || !nearby(position, playerPosition(victimRow, match))) return 'Alvo fora de alcance ou ataque recarregando.';
      victim.alive = false;
      victim.death = playerPosition(victimRow, match);
      match.bodies.push({ seat: victim.seat, ...victim.death });
      member.killReady = now + killDelay;
    } else if (input.action === 'report') {
      const body = match.bodies.find(b => b.seat === input.target && nearby(position, b));
      if (!body) return 'Aproxime-se do corpo para denunciar.';
      openMeeting(match, now, member.name + ' encontrou ' + match.members.find(m => m.seat === body.seat).name + '.');
    } else if (input.action === 'meeting') {
      if (match.sabotage || !member.emergency || !nearby(position, meetingPoint)) return 'O botão está indisponível.';
      member.emergency = false;
      openMeeting(match, now, member.name + ' convocou uma reunião.');
    } else if (input.action === 'repair') {
      const panel = panels.find(p => p.id === input.target);
      const sabotage = match.sabotage;
      const valid = sabotage && panel && (sabotage.type === 'light' ? panel.id === 'light' : panel.id.startsWith('pressure-'));
      if (!valid || !nearby(position, panel)) return 'Aproxime-se do painel ativo.';
      if (sabotage.type === 'light') match.sabotage = null;
      else {
        if (Object.hasOwn(sabotage.repairs, panel.id)) return 'Este painel já foi reparado.';
        if (Object.values(sabotage.repairs).includes(member.seat)) return 'Outro jogador precisa acionar o segundo painel.';
        sabotage.repairs[panel.id] = member.seat;
        if (Object.keys(sabotage.repairs).length === 2) match.sabotage = null;
      }
    } else return 'Ação desconhecida.';
  }
  if (match.phase === 'playing') checkWinner(match, now);
}
