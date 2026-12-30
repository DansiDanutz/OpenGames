/* Paper in the colours of the two players flies up from both corners when somebody wins. It never takes a tap, and
   who asked the phone for less motion does not see it. */
const COLOURS = ['#ff9a08', '#19d3ad', '#ffc44d', '#f8f4ff'], EACH = 46, LASTS_MS = 2600, FALL = 1500;
export function cheer() {
  if (matchMedia('(prefers-reduced-motion:reduce)').matches || document.hidden || document.getElementById('cheer')) return;
  const canvas = Object.assign(document.createElement('canvas'), { id: 'cheer', ariaHidden: 'true' });
  document.body.append(canvas);
  const pen = canvas.getContext('2d'), scale = Math.min(2, devicePixelRatio), wide = canvas.clientWidth, high = canvas.clientHeight;
  canvas.width = wide * scale;
  canvas.height = high * scale;
  const power = Math.sqrt(2 * FALL * high), any = (from, to) => from + Math.random() * (to - from);
  const papers = Array.from({ length: EACH * 2 }, (_, i) => {
    const side = i % 2 ? -1 : 1, lean = any(0.12, 0.62), speed = power * any(0.55, 1.05);
    return { x: side > 0 ? -10 : wide + 10, y: high * 0.96, vx: side * Math.sin(lean) * speed, vy: -Math.cos(lean) * speed, size: any(7, 13), turn: any(0, 6), spin: any(-7, 7), flip: any(0, 6), late: any(0, 0.18), colour: COLOURS[i % COLOURS.length], isRound: i % 5 === 0 };
  });
  let begin = null, before = 0;
  function frame(now) {
    begin ??= now;
    const age = (now - begin) / 1000, dt = Math.min(0.04, age - before);
    before = age;
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, wide, high);
    pen.globalAlpha = Math.min(1, (LASTS_MS / 1000 - age) / 0.5);
    for (const p of papers) {
      if (age < p.late) continue;
      p.vx *= 1 - 1.3 * dt;
      p.vy = Math.min(p.vy + FALL * dt, 260);              // paper does not fall like a stone
      p.x += p.vx * dt + Math.sin(age * 5 + p.flip) * 0.7;
      p.y += p.vy * dt;
      pen.save();
      pen.translate(p.x, p.y);
      pen.rotate(p.turn + p.spin * age);
      pen.scale(1, Math.cos(p.flip + age * 9));
      pen.fillStyle = p.colour;
      if (p.isRound) { pen.beginPath(); pen.arc(0, 0, p.size / 2, 0, 7); pen.fill(); } else pen.fillRect(-p.size / 2, -p.size / 3, p.size, p.size / 1.5);
      pen.restore();
    }
    if (now - begin < LASTS_MS) requestAnimationFrame(frame); else canvas.remove();
  }
  requestAnimationFrame(frame);
  setTimeout(() => canvas.remove(), LASTS_MS + 1500);      // a page in the background gets no frames
}
