const strokes = [
  { color: '#dce66a', points: [[-80, 310], [320, 170], [710, 84], [1090, -74]], width: 235 },
  { color: '#fbd53c', points: [[-90, 295], [297, 163], [662, 139], [1150, -115]], width: 141 },
  { color: '#ffed79', points: [[-100, 367], [368, 270], [775, 161], [1470, -28]], width: 180 },
  { color: '#9fc94e', points: [[-155, 855], [424, 647], [785, 575], [1160, 359], [1550, 203]], width: 230 },
  { color: '#519e44', points: [[-145, 905], [383, 758], [676, 680], [1118, 436], [1534, 287]], width: 212 },
  { color: '#227047', points: [[-165, 976], [375, 809], [717, 738], [1100, 516], [1545, 365]], width: 182 },
  { color: '#184f39', points: [[-80, 981], [388, 881], [737, 794], [1112, 625], [1535, 441]], width: 143 },
  { color: '#1a5038', points: [[974, -118], [1252, 37], [1565, 80]], width: 190 },
  { color: '#3b863e', points: [[1095, -150], [1285, 5], [1541, 23]], width: 120 },
  { color: '#c3df67', points: [[-100, 502], [246, 410], [476, 359]], width: 85 },
  { color: '#edc534', points: [[-115, 476], [193, 424], [494, 317]], width: 29 },
  { color: '#d6e772', points: [[755, 858], [1072, 747], [1488, 627]], width: 117 },
  { color: '#f3d044', points: [[815, 952], [1119, 809], [1550, 716]], width: 160 },
  { color: '#ffeb68', points: [[915, 953], [1180, 850], [1540, 786]], width: 82 },
  { color: '#80b94d', points: [[-62, -25], [103, 10], [255, -30]], width: 75 },
];

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function paintHome(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const noise = document.createElement('canvas');
  noise.width = noise.height = 128;
  const grain = noise.getContext('2d');
  const random = randomSequence(1324);
  for (let i = 0; i < 4300; i++) {
    grain.fillStyle = i % 2 ? '#38532626' : '#fffeca77';
    grain.fillRect(random() * 128, random() * 128, 0.45 + random() * 1.7, 0.45 + random() * 1.6);
  }
  const pattern = ctx.createPattern(noise, 'repeat');

  function draw() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const scale = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.round(width * scale), h = Math.round(height * scale);
    if (canvas.width === w && canvas.height === h && canvas.dataset.painted) return;
    canvas.width = w;
    canvas.height = h;
    canvas.dataset.painted = 'true';
    ctx.setTransform(w / 1440, 0, 0, h / 900, 0, 0);
    const base = ctx.createLinearGradient(0, 0, 1440, 900);
    base.addColorStop(0, '#fbe684');
    base.addColorStop(0.50, '#fff7b0');
    base.addColorStop(1, '#d7eb8d');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 1440, 900);
    const rand = randomSequence(2027);
    for (const stroke of strokes) {
      ctx.strokeStyle = stroke.color;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      // Overlapping, staggered bristles leave irregular gaps at the edges.
      for (let i = 0; i < 48; i++) {
        const lift = (rand() - 0.5) * stroke.width;
        const drift = (rand() - 0.5) * 270;
        ctx.lineWidth = 3 + rand() * stroke.width * 0.11;
        ctx.globalAlpha = 0.31 + rand() * 0.56;
        ctx.beginPath();
        for (const [j, [x, y]] of stroke.points.entries()) {
          const bow = (rand() - 0.5) * 17;
          const pointX = x + drift * (j === 0 ? 1 : 0.4);
          if (j === 0) ctx.moveTo(pointX, y + lift);
          else ctx.lineTo(pointX, y + lift + bow);
        }
        ctx.stroke();
      }
    }
    for (const [cx, cy, color] of [
      [87, 583, '#347942'], [144, 559, '#f5ce37'], [1250, 285, '#4a9a45'],
      [1256, 221, '#95bd42'], [341, 495, '#e2b62c'], [1047, 564, '#d7e878'],
      [1319, 660, '#eac235'], [196, 770, '#a6cb5b'], [1398, 486, '#bfe066'],
    ]) {
      ctx.fillStyle = color;
      for (let i = 0; i < 36; i++) {
        const angle = rand() * Math.PI * 2;
        const distance = rand() ** 1.5 * 196;
        const x = cx + Math.cos(angle) * distance * 1.24;
        const y = cy + Math.sin(angle) * distance * 0.65;
        const size = (1 - distance / 196) * (3 + rand() ** 2 * 16);
        ctx.globalAlpha = 0.37 + rand() * 0.59;
        ctx.beginPath();
        ctx.ellipse(x, y, size * (1 + rand()), size * (0.33 + rand() * 0.51), angle - 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
  }

  new ResizeObserver(draw).observe(canvas);
  draw();
}
