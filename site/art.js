const width = 900;
const height = 930;
const gold = '#f5d28e';

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function ellipse(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function glow(ctx, x, y, radius, color) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, color);
  fill.addColorStop(1, '#ffffff00');
  ellipse(ctx, x, y, radius, radius, fill);
}

function star(ctx, x, y, size, color, points = 4) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = i * Math.PI / points - Math.PI / 2;
    const r = i % 2 ? size * .24 : size;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, x1, y1, x2, y2, colors) {
  const fill = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function shape(ctx, points, color) {
  ctx.beginPath();
  points.forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function parcel(ctx, x, y, w, h, color, ribbon) {
  const depth = w * .20;
  shape(ctx, [[x, y], [x + depth, y - depth], [x + w + depth, y - depth], [x + w, y]], color);
  shape(ctx, [[x + w, y], [x + w + depth, y - depth], [x + w + depth, y + h - depth], [x + w, y + h]], '#122118');
  ctx.fillStyle = gradient(ctx, x, y, x + w, y + h, [color, '#252d23']);
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = ribbon;
  ctx.fillRect(x + w * .43, y, w * .14, h);
  shape(ctx, [[x + w * .43, y], [x + w * .43 + depth, y - depth], [x + w * .57 + depth, y - depth], [x + w * .57, y]], ribbon);
  ctx.strokeStyle = ribbon;
  ctx.lineWidth = Math.max(w * .025, 2);
  ctx.beginPath();
  ctx.moveTo(x + w * .58, y - depth * .4);
  ctx.bezierCurveTo(x + w * .03, y - depth, x + w * .2, y - depth * 2.8, x + w * .58, y - depth * .4);
  ctx.bezierCurveTo(x + w, y - depth * 3, x + w * 1.12, y - depth * 1.2, x + w * .58, y - depth * .4);
  ctx.stroke();
}

function pine(ctx, accent) {
  const rand = seeded(8324);
  const foliage = ['#162e23', '#1d4132', '#28503a', '#345941', '#426a4c', '#517354', '#718063'];
  ctx.fillStyle = gradient(ctx, 435, 720, 470, 808, ['#684b2f', '#32291e']);
  ctx.fillRect(433, 704, 34, 102);
  for (let tier = 7; tier >= 0; tier--) {
    const t = tier / 7;
    const top = 138 + tier * 69;
    const bottom = top + 125 + t * 70;
    const spread = 43 + t * 250;
    ctx.beginPath();
    ctx.moveTo(450, top);
    ctx.bezierCurveTo(450 + spread * .30, top + 68, 450 + spread * .77, bottom - 28, 450 + spread, bottom);
    ctx.quadraticCurveTo(450, bottom + 55 - t * 8, 450 - spread, bottom - 5);
    ctx.bezierCurveTo(450 - spread * .68, bottom - 39, 450 - spread * .24, top + 58, 450, top);
    ctx.fillStyle = gradient(ctx, 330, top, 520, bottom + 20, ['#45694c', '#264936', '#152e25', '#0c231d']);
    ctx.fill();
    for (let i = 0; i < 670; i++) {
      const v = rand();
      const u = rand() * 2 - 1;
      const x = 450 + u * spread * Math.pow(v, .8);
      const y = top + v * (bottom - top) + (1 - u ** 2) * v * 30;
      const length = 4 + rand() * (12 + 13 * t);
      const shade = Math.floor(rand() * foliage.length);
      ctx.globalAlpha = .30 + rand() * .65;
      ctx.strokeStyle = foliage[Math.max(0, shade - (u > .30 ? 1 : 0))];
      ctx.lineWidth = 1 + rand() * 2.5;
      ctx.beginPath();
      ctx.moveTo(x - length * u * .66, y - length * .5);
      ctx.quadraticCurveTo(x, y, x + length * u * .31, y + length * .25);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  for (let band = 0; band < 5; band++) {
    const range = 75 + band * 43;
    const y0 = 307 + band * 96;
    ctx.beginPath();
    for (let i = 0; i <= 80; i++) {
      const u = i / 80;
      ctx.lineTo(450 + (u * 2 - 1) * range, y0 + (u - .50) * 59 + Math.sin(u * Math.PI) * (26 + band * 3));
    }
    ctx.strokeStyle = '#f0c9867d';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    for (let i = 0; i < 17 + band * 5; i++) {
      const u = rand();
      const x = 450 + (u * 2 - 1) * range;
      const y = y0 + (u - .50) * 59 + Math.sin(u * Math.PI) * (26 + band * 3) + (rand() - .5) * 11;
      glow(ctx, x, y, 8 + rand() * 8, '#fbd08875');
      ellipse(ctx, x, y, 1.4 + rand() * 1.6, 1.6, rand() > .3 ? '#fff0b9' : '#d68f69');
    }
  }
  for (const [x, y, r, color] of [
    [434, 264, 8, '#c37157'], [493, 382, 10, '#e5b46d'], [367, 430, 11, '#b4483e'],
    [558, 491, 11, '#bd614b'], [423, 535, 9, '#e5b46d'], [524, 579, 12, '#c44e40'],
    [308, 624, 12, '#ddad64'], [372, 690, 11, '#bc554b'], [607, 686, 12, '#e4bc79'],
    [478, 725, 15, '#a84539']
  ]) {
    const ball = ctx.createRadialGradient(x - r * .35, y - r * .4, 1, x, y, r);
    ball.addColorStop(0, '#ffe3b9');
    ball.addColorStop(.30, color);
    ball.addColorStop(1, '#542e24');
    ctx.fillStyle = '#e5c786';
    ctx.fillRect(x - 2.5, y - r - 4, 5, 5);
    ellipse(ctx, x, y, r, r, ball);
  }
  glow(ctx, 450, 128, 84, '#ffda825c');
  star(ctx, 450, 128, 36, accent);
  star(ctx, 450, 128, 22, '#fff1c1');
  parcel(ctx, 251, 754, 82, 58, '#a15f48', '#dfb87c');
  parcel(ctx, 331, 774, 66, 45, '#617252', '#d8b97d');
  parcel(ctx, 524, 753, 96, 67, '#98624b', '#dfb87c');
  parcel(ctx, 612, 782, 61, 37, '#4b674e', '#d8b97d');
}

function alternate(ctx, theme, accent) {
  if (theme === 'gift') {
    glow(ctx, 450, 480, 310, '#f7d18828');
    parcel(ctx, 252, 409, 330, 245, '#ac5247', accent);
    parcel(ctx, 558, 585, 100, 78, '#648265', '#e5c797');
  }
  if (theme === 'stars') {
    glow(ctx, 448, 450, 313, '#b3c2d04e');
    ctx.strokeStyle = '#f7d49680';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const points = [[327, 310], [472, 370], [568, 306], [592, 496], [454, 560], [324, 521], [327, 310], [454, 560]];
    points.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.stroke();
    points.slice(0, 6).forEach(([x, y], i) => {
      glow(ctx, x, y, 58, '#ffe7ad80');
      star(ctx, x, y, i === 1 ? 38 : 24, accent);
    });
  }
  if (theme === 'mail') {
    glow(ctx, 445, 460, 300, '#f7d18834');
    ctx.fillStyle = gradient(ctx, 240, 340, 640, 600, ['#d38d70', '#9a4941', '#673832']);
    ctx.beginPath();
    ctx.roundRect(237, 340, 426, 260, 24);
    ctx.fill();
    shape(ctx, [[237, 574], [450, 413], [663, 574], [647, 600], [253, 600]], '#b86752');
    shape(ctx, [[237, 362], [450, 519], [663, 362], [646, 340], [255, 340]], '#cf8b70');
    ellipse(ctx, 450, 512, 31, 31, '#8e4238');
    star(ctx, 450, 512, 19, accent);
  }
}

export function draw(canvas, theme, accent) {
  const ctx = canvas.getContext('2d');
  const rand = seeded(2001);
  ctx.clearRect(0, 0, width, height);
  glow(ctx, 450, 490, 412, '#87ad7924');
  for (let i = 0; i < 240; i++) {
    const x = 58 + rand() * 784;
    const y = 26 + rand() * 797;
    const edge = Math.sin((x - 50) / 800 * Math.PI);
    if (rand() > edge) continue;
    const size = rand() ** 2 * 2.2 + .55;
    ctx.globalAlpha = .10 + rand() * .55;
    ellipse(ctx, x, y, size, size, rand() > .4 ? '#e4ece2' : gold);
  }
  for (const [x, y, r] of [[232, 232, 11], [675, 275, 9], [144, 415, 7], [741, 516, 10], [605, 156, 6], [181, 657, 5], [681, 390, 4]]) {
    ctx.globalAlpha = .6;
    star(ctx, x, y, r, '#f1d89f');
  }
  ctx.globalAlpha = 1;
  if (theme !== 'custom') ellipse(ctx, 450, 822, 330, 47, '#08120e73');
  if (theme === 'tree') pine(ctx, accent);
  else alternate(ctx, theme, accent);
}

export function position(index, theme) {
  if (theme === 'tree') {
    const points = [[45, 31], [57, 40], [38, 45], [53, 52], [63, 54], [33, 58], [43, 61], [57, 66],
      [69, 68], [29, 70], [40, 73], [51, 74], [62, 76], [73, 79], [25, 80], [46, 82], [55, 80], [36, 82]];
    return points[index % points.length];
  }
  const angle = index / 18 * Math.PI * 2 - Math.PI / 2;
  return [50 + Math.cos(angle) * 29, 51 + Math.sin(angle) * 30];
}
