const rooms = [
  { name: 'Central', x: 378, y: 207, w: 244, h: 186, color: '#264352' },
  { name: 'Estufa', x: 56, y: 60, w: 227, h: 150, color: '#254841' },
  { name: 'Escuta', x: 715, y: 67, w: 217, h: 139, color: '#393e59' },
  { name: 'Oficina', x: 65, y: 395, w: 218, h: 149, color: '#4a3c43' },
  { name: 'Observatório', x: 719, y: 392, w: 218, h: 156, color: '#2e4059' },
  { name: 'Arquivo', x: 394, y: 460, w: 213, h: 95, color: '#433e55' }
];

const corridors = [
  { x: 267, y: 121, w: 159, h: 48 }, { x: 378, y: 138, w: 48, h: 125 },
  { x: 576, y: 126, w: 153, h: 48 }, { x: 576, y: 143, w: 48, h: 115 },
  { x: 140, y: 190, w: 48, h: 219 }, { x: 813, y: 190, w: 48, h: 220 },
  { x: 269, y: 446, w: 141, h: 48 }, { x: 590, y: 445, w: 145, h: 48 },
  { x: 477, y: 375, w: 48, h: 98 }
];

const floor = [...rooms, ...corridors];
const capacity = 24;
const stations = [
  { id: 'garden', name: 'Sensores da estufa', x: 108, y: 131, symbol: '◆' },
  { id: 'radio', name: 'Antena de escuta', x: 876, y: 136, symbol: '≋' },
  { id: 'shop', name: 'Carga da oficina', x: 112, y: 471, symbol: 'ϟ' },
  { id: 'scope', name: 'Lente do observatório', x: 882, y: 465, symbol: '◎' },
  { id: 'archive', name: 'Registros do arquivo', x: 441, y: 513, symbol: '▤' }
];
const meetingPoint = { id: 'meeting', name: 'Convocar reunião', x: 500, y: 300, symbol: '!' };
const vents = [
  { id: 'west-north', name: 'Estufa', x: 87, y: 181, to: 'west-south', symbol: '▥' },
  { id: 'west-south', name: 'Oficina', x: 94, y: 517, to: 'west-north', symbol: '▥' },
  { id: 'east-north', name: 'Escuta', x: 906, y: 178, to: 'east-south', symbol: '▥' },
  { id: 'east-south', name: 'Observatório', x: 910, y: 522, to: 'east-north', symbol: '▥' }
];
const panels = [
  { id: 'light', name: 'Religar iluminação', x: 239, y: 506, symbol: '☼' },
  { id: 'pressure-a', name: 'Equalizar pressão — Estufa', x: 227, y: 105, symbol: '↕' },
  { id: 'pressure-b', name: 'Equalizar pressão — Observatório', x: 773, y: 502, symbol: '↕' }
];

function spawn(seat) {
  return { x: 410 + 45 * (seat % 5), y: 246 + 30 * Math.floor(seat / 5) };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function lineOfSight(a, b) {
  const samples = Math.ceil(distance(a, b) / 6);
  for (let i = 1; i < samples; i++) {
    const fraction = i / samples;
    if (!onFloor(a.x + (b.x - a.x) * fraction, a.y + (b.y - a.y) * fraction)) return false;
  }
  return true;
}
function onFloor(x, y) {
  return floor.some(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
}

function fits(x, y) {
  return onFloor(x - 11, y - 11) && onFloor(x + 11, y - 11)
    && onFloor(x - 11, y + 11) && onFloor(x + 11, y + 11);
}

function advance(x, y, dx, dy, seconds, ghost = false) {
  const magnitude = Math.max(1, Math.hypot(dx, dy));
  const distance = 155 * seconds;
  const steps = Math.max(1, Math.ceil(distance / 5));
  const sx = distance * dx / magnitude / steps;
  const sy = distance * dy / magnitude / steps;
  for (let step = 0; step < steps; step++) {
    if (ghost || fits(x + sx, y)) x += sx;
    if (ghost || fits(x, y + sy)) y += sy;
  }
  return { x: Math.min(970, Math.max(30, x)), y: Math.min(570, Math.max(30, y)) };
}
