// Original pictograms on a 48-unit grid. Client names are plain text.
const shapes = [
  'M16 11 4 24 16 37 M32 11 44 24 32 37 M28 6 20 42',
  'M7 11 21 24 7 37 M25 37H42',
  'M8 6 40 23 26 26 21 41Z',
  'M4 29 15 14 24 27 33 14 44 29 M12 36H36',
  'M7 24Q22 1 41 14L37 32Q17 46 7 24Z M15 26Q21 17 32 19',
  'M9 17H39V40H9Z M16 17V9H32V17 M17 26V30 M31 26V30',
  'M10 12H38V36H10Z M11 20H37 M17 27H24',
  'M20 6V42 M28 6V42 M6 20H42 M6 28H42',
  'M6 34 34 6 42 14 14 42H6Z M26 14 34 22',
  'M24 4V44 M4 24H44 M17 11 24 4 31 11 M17 37 24 44 31 37 M11 17 4 24 11 31 M37 17 44 24 37 31',
  'M6 13H42V35H6Z M14 21H14.5 M24 21H24.5 M34 21H34.5 M17 28H31',
  'M9 9H39V39H9Z M16 23 23 30 34 17',
];
const ink = '#19191e';
const paper = '#fffdfa';

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d');
}

function box(ctx, x, y, w, h, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

export function sticker(index, color = ink, name = '') {
  const ctx = surface(name ? 540 : 192, 192);
  ctx.scale(3, 3);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.shadowColor = '#06031055';
  ctx.shadowOffsetY = 4;
  ctx.shadowBlur = 6;
  if (name) {
    box(ctx, 4, 10, 172, 44, 22, paper);
    ctx.shadowColor = 'transparent';
    box(ctx, 7, 13, 166, 38, 19, ink);
    ctx.fillStyle = paper;
    ctx.font = 'bold 19px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(name, 102, 39, 111);
    ctx.translate(15, 18);
    ctx.scale(.56, .56);
  } else {
    ctx.translate(8, 8);
  }
  const path = new Path2D(shapes[index]);
  if (!name) {
    ctx.strokeStyle = paper;
    ctx.lineWidth = 13;
    ctx.stroke(path);
    ctx.shadowColor = 'transparent';
  }
  ctx.strokeStyle = name ? paper : color;
  ctx.lineWidth = 5.6;
  ctx.stroke(path);
  return ctx.canvas;
}

export function faces(logo) {
  const dark = surface(512, 512);
  const orange = surface(512, 512);
  const lid = surface(512, 512);
  const spectrum = ['#f75b34', '#ffc24d', '#ec557c', '#967bfe', '#58c4e9', '#53d8ab'];
  for (const ctx of [dark, orange, lid]) {
    const fill = ctx.createLinearGradient(50, 0, 430, 512);
    const colors = ctx === dark ? ['#343338', '#08080a'] :
      ctx === orange ? ['#ff9826', '#f23919'] : ['#fff6e5', '#ffb463'];
    fill.addColorStop(0, colors[0]);
    fill.addColorStop(1, colors[1]);
    box(ctx, 0, 0, 512, 512, 0, fill);
    if (ctx !== lid) {
      for (let i = 0; i < 12; i++) {
        box(ctx, 34 + i * 37, 433, 32, 15, 4, spectrum[i % 6]);
      }
    }
  }
  dark.drawImage(logo, 81, 28, 350, 350);
  dark.textAlign = 'center';
  dark.fillStyle = paper;
  dark.font = 'bold 46px -apple-system, sans-serif';
  dark.fillText('OpenSkydive', 256, 391);
  orange.fillStyle = paper;
  orange.fill(new Path2D('M146 85 Q143 68 161 76 L384 193 Q401 203 383 211 L283 235 L248 321 Q240 337 231 319 Z'));
  orange.font = '900 66px -apple-system, sans-serif';
  orange.textAlign = 'center';
  orange.fillText('MCP', 256, 400);
  box(lid, 75, 186, 362, 140, 66, '#fff7ed');
  box(lid, 83, 191, 346, 126, 62, '#a03f23');
  box(lid, 91, 215, 330, 98, 49, ink);
  for (let i = 0; i < 6; i++) box(lid, 128 + i * 45, 254, 30, 20, 9, spectrum[i]);
  return [orange, orange, lid, lid, dark, dark].map(ctx => ctx.canvas);
}
