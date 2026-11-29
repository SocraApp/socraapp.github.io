export function mountCursor(cursor, motion) {
  const root = document.documentElement;
  const pointer = matchMedia('(hover: hover) and (pointer: fine)');
  const controls = 'a[href], button:not(:disabled), summary, input[type="range"], [role="button"], [role="tab"]';
  let point;
  let ring;
  let frame = 0;
  let lastTime = 0;

  function paint(now) {
    frame = 0;
    if (!point) return;
    const damping = 1 - Math.exp(-Math.min(now - lastTime, 30) / 25);
    lastTime = now;
    ring.x += (point.x - ring.x) * damping;
    ring.y += (point.y - ring.y) * damping;

    cursor.style.transform = 'translate3d(' + point.x + 'px,' + point.y + 'px,0)';
    const dx = ring.x - point.x;
    const dy = ring.y - point.y;
    cursor.style.setProperty('--ring-x', dx + 'px');
    cursor.style.setProperty('--ring-y', dy + 'px');
    const hit = document.elementFromPoint(point.x, point.y);
    cursor.toggleAttribute('data-link', Boolean(hit?.closest(controls)));
    if (Math.abs(dx) + Math.abs(dy) > .25) requestPaint();
  }

  function requestPaint() {
    if (point && !frame) frame = requestAnimationFrame(paint);
  }

  function move(event) {
    if (event.pointerType !== 'mouse' || !pointer.matches || !motion.matches) return;
    const { clientX: x, clientY: y } = event;
    if (x >= root.clientWidth || y >= root.clientHeight || x < 0 || y < 0) {
      hide();
      return;
    }
    if (!point) {
      ring = { x, y };
      lastTime = performance.now();
      cursor.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
      root.setAttribute('data-cinema-pointer', '');
    }
    point = { x, y };
    requestPaint();
  }

  function hide() {
    point = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    root.removeAttribute('data-cinema-pointer');
    cursor.removeAttribute('data-pressed');
    cursor.removeAttribute('data-link');
  }

  window.addEventListener('pointermove', move, { passive: true });
  root.addEventListener('pointerleave', hide);
  window.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && point) cursor.setAttribute('data-pressed', '');
  }, { passive: true });
  for (const event of ['pointerup', 'pointercancel', 'dragend']) {
    window.addEventListener(event, () => cursor.removeAttribute('data-pressed'), { passive: true });
  }
  window.addEventListener('scroll', requestPaint, { passive: true });
  document.addEventListener('toggle', requestPaint, true);
  window.addEventListener('blur', hide);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); });
  motion.addEventListener('change', hide);
  pointer.addEventListener('change', hide);
}

function randomStream(seed) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function canvasFit(canvas, ctx) {
  const bounds = canvas.getBoundingClientRect();
  const density = Math.min(devicePixelRatio, 1.6);
  canvas.width = Math.round(bounds.width * density);
  canvas.height = Math.round(bounds.height * density);
  ctx.setTransform(density, 0, 0, density, 0, 0);
  return { width: bounds.width, height: bounds.height };
}

export function mountCollision(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { draw() {}, clear() {} };
  const random = randomStream(1927);
  const particles = Array.from({ length: 174 }, (_, index) => {
    const angle = random() * Math.PI * 2;
    const speed = .22 + random() ** .58 * 1.35;
    return {
      vx: Math.cos(angle) * speed * (index % 4 ? 1 : 1.4),
      vy: Math.sin(angle) * speed * (index % 4 ? .68 : 1.25),
      life: .62 + random() * 1.46,
      delay: index % 3 ? random() * .19 : 0,
      length: .035 + random() * .105,
      size: .45 + random() * 1.55,
      chip: index % 13 === 0
    };
  });
  let size;
  let clearFrame = true;
  new ResizeObserver(() => { size = canvasFit(canvas, ctx); clearFrame = true; }).observe(canvas);

  function clear() {
    if (!size || clearFrame) return;
    ctx.clearRect(0, 0, size.width, size.height);
    clearFrame = true;
  }

  function draw(age, narrow) {
    if (!size) return;
    if (age < 0 || age > 2.25) { clear(); return; }
    clear();
    clearFrame = false;
    const { width, height } = size;
    const unit = Math.min(560, width * .47);
    const x0 = width * (narrow ? .50 : .504);
    const y0 = height * (narrow ? .50 : .52);
    const drag = seconds => (1 - Math.exp(-seconds * 2.35)) * .62;
    ctx.globalCompositeOperation = 'lighter';

    const flash = Math.exp(-age * 8);
    const spread = unit * (.13 + age * .54);
    if (flash > .014) {
      const light = ctx.createRadialGradient(x0, y0, 0, x0, y0, spread);
      light.addColorStop(0, 'rgba(255,241,194,' + flash * .92 + ')');
      light.addColorStop(.25, 'rgba(255,165,57,' + flash * .60 + ')');
      light.addColorStop(1, 'rgba(199,91,15,0)');
      ctx.fillStyle = light;
      ctx.fillRect(x0 - spread, y0 - spread, spread * 2, spread * 2);
    }

    if (age < .62) {
      ctx.strokeStyle = 'rgba(255,196,124,' + Math.max(0, .45 * (1 - age / .62)) + ')';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const radius = unit * (.025 + age * .62);
      ctx.ellipse(x0, y0, radius, radius * .55, -.22, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (const particle of particles) {
      const flight = age - particle.delay;
      if (flight < 0 || flight > particle.life) continue;
      const tail = Math.max(0, flight - particle.length);
      const opacity = (1 - flight / particle.life) ** 1.15;
      const x = x0 + particle.vx * drag(flight) * unit;
      const y = y0 + (particle.vy * drag(flight) + .42 * flight ** 2) * unit;
      const tx = x0 + particle.vx * drag(tail) * unit;
      const ty = y0 + (particle.vy * drag(tail) + .42 * tail ** 2) * unit;

      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = 'rgba(153,52,10,' + opacity * .54 + ')';
      ctx.lineWidth = particle.size * 3.2;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(247,98,16,' + opacity * .88 + ')';
      ctx.lineWidth = particle.size * 1.8;
      ctx.stroke();

      ctx.fillStyle = 'rgba(255,234,172,' + opacity + ')';
      const radius = particle.size * (particle.chip ? 1.7 : .58);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  return { draw, clear };
}

export function mountFractureEmbers(canvas, motion) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const random = randomStream(911);
  const particles = Array.from({ length: 33 }, () => ({
    x: .67 + random() * .28,
    y: .22 + random() * .72,
    offset: random(),
    drift: -.012 - random() * .063,
    size: .35 + random() * 1.35,
    cycle: 2.8 + random() * 4.2
  }));
  let frame;
  let size;
  let visible = true;

  function draw(now) {
    frame = undefined;
    if (!size || !motion.matches || !visible || document.hidden) return;
    const { width, height } = size;
    const photoWidth = Math.max(width, height * 1672 / 941);
    const photoHeight = photoWidth * 941 / 1672;
    const position = parseFloat(getComputedStyle(canvas.parentElement).getPropertyValue('--plate-position')) || 1;
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const age = (now / 1000 / p.cycle + p.offset) % 1;
      const x = (width - photoWidth) * position + (p.x + age * p.drift) * photoWidth;
      const y = (height - photoHeight) / 2 + (p.y - age * .16) * photoHeight;
      if (x < 0 || x > width) continue;
      const intensity = Math.sin(age * Math.PI) ** 2 * .8;
      ctx.fillStyle = 'rgba(245,134,43,' + intensity * .26 + ')';
      ctx.beginPath();
      ctx.arc(x, y, p.size * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,221,144,' + intensity + ')';
      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    requestDraw();
  }

  function requestDraw() {
    if (motion.matches && visible && !document.hidden && !frame) frame = requestAnimationFrame(draw);
    else if (!motion.matches && size) ctx.clearRect(0, 0, size.width, size.height);
  }
  new ResizeObserver(() => { size = canvasFit(canvas, ctx); requestDraw(); }).observe(canvas);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; requestDraw(); }).observe(canvas);
  motion.addEventListener('change', requestDraw);
  document.addEventListener('visibilitychange', requestDraw);
}
