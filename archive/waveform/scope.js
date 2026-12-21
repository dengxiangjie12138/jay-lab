(() => {
  'use strict';
  const root = document.getElementById('scope');
  if (!root) return;

  root.innerHTML = `
    <div class="scope-controls">
      <div class="scope-heading"><strong>交错 PWM</strong><span>100 kHz</span></div>
      <div>
        <div class="scope-label" id="scope-phase-label">相数</div>
        <div class="scope-phases" role="group" aria-labelledby="scope-phase-label">
          ${[1, 2, 3, 4].map(n => `<button type="button" data-phase="${n}" aria-pressed="${n === 2}">${n} 相</button>`).join('')}
        </div>
      </div>
      <div>
        <label class="scope-label" for="scope-duty">占空比<output id="scope-percent" for="scope-duty">40%</output></label>
        <input type="range" id="scope-duty" min="0" max="100" step="1" value="40">
        <div class="scope-limits" aria-hidden="true"><span>0%</span><span>100%</span></div>
      </div>
      <div class="scope-stats">
        <div>周期<strong>10 μs</strong></div>
        <div>相邻相移<strong id="scope-offset"></strong></div>
      </div>
    </div>
    <div class="scope-display">
      <div class="scope-legend">
        <span>各相电平</span><span>同时为高的相数</span>
        <small>理想模型 · 非实测</small>
      </div>
      <svg role="img" aria-label="交错 PWM 理想波形"></svg>
    </div>`;

  const buttons = root.querySelectorAll('[data-phase]');
  const duty = root.querySelector('#scope-duty');
  const svg = root.querySelector('svg');
  const offset = root.querySelector('#scope-offset');
  const percent = root.querySelector('#scope-percent');
  let phases = 2;

  function draw() {
    const d = Number(duty.value);
    const shift = phases === 1 ? '—' : `${360 / phases}° · ${Number((10 / phases).toFixed(2))} μs`;
    offset.textContent = shift;
    percent.textContent = d + '%';
    duty.setAttribute('aria-valuetext', d + '%');
    duty.style.setProperty('--duty', d + '%');
    const width = svg.clientWidth;
    const height = svg.clientHeight;
    if (!width || !height) return;

    // 1200 ticks represent one period exactly for 1–4 phases and 1% duty steps.
    const period = 1200;
    const end = period * 2;
    const pulse = d * period / 100;
    const shifts = Array.from({ length: phases }, (_, i) => i * period / phases);
    const events = new Set([0]);
    for (const start of shifts) {
      for (let t = start - period; t < end; t += period) {
        if (t > 0) events.add(t);
        if (t + pulse > 0 && t + pulse < end) events.add(t + pulse);
      }
    }
    const samples = [...events].sort((a, b) => a - b).map(t => {
      const levels = shifts.map(s => Number((t + period - s) % period < pulse));
      return { t, levels, count: levels.reduce((a, b) => a + b, 0) };
    });
    const counts = samples.map(s => s.count);
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    svg.setAttribute('aria-label', `100 kHz 交错 PWM 理想波形，${phases} 相，占空比 ${d}%，同时为高的相数为 ${min === max ? min : min + ' 至 ' + max}，横轴 0 到 20 微秒。`);
    const left = width < 420 ? 46 : 60;
    const right = width - 15;
    const bottom = height - 28;
    const totalH = Math.max(62, 16 * phases, (bottom - 25) / (phases + 1) * .82);
    const lane = (bottom - totalH - 20) / phases;
    const x = t => left + t * (right - left) / end;
    const parts = [];
    const label = (a, b, txt, cls = '', anchor = 'middle') =>
      parts.push(`<text x="${a}" y="${b}" class="${cls}" text-anchor="${anchor}" dy=".35em">${txt}</text>`);
    const line = (x1, y1, x2, y2, cls) =>
      parts.push(`<path class="${cls}" d="M${x1} ${y1}L${x2} ${y2}"/>`);
    for (let tick = 0; tick <= 8; tick++) {
      const px = x(tick * period / 4);
      line(px, 5, px, bottom, tick % 2 ? 'minor' : 'grid');
      if (tick % 2 === 0) label(px, bottom + 18, tick === 8 ? '20 μs' : tick * 2.5);
    }
    function trace(base, step, value, cls) {
      let path = '';
      let prev;
      for (const s of samples) {
        const v = value(s);
        if (v === prev) continue;
        const y = base - v * step;
        path += path ? `H${x(s.t)}V${y}` : `M${left} ${y}`;
        prev = v;
      }
      path += `H${right}`;
      parts.push(`<path class="${cls} shade" d="${path}V${base}H${left}Z"/><path class="${cls} wave" d="${path}"/>`);
    }
    shifts.forEach((_, i) => {
      const high = 5 + i * lane + lane * .12;
      const low = high + lane * .65;
      label(0, (high + low) / 2, `相 ${i + 1}`, 'channel', 'start');
      label(left - 10, high, 1);
      label(left - 10, low, 0);
      line(left, high, right, high, 'minor');
      line(left, low, right, low, 'grid');
      trace(low, low - high, s => s.levels[i], 'pwm');
    });
    label(0, bottom - totalH / 2, '合计', 'channel', 'start');
    for (let n = 0; n <= phases; n++) {
      const y = bottom - n * totalH / phases;
      label(left - 10, y, n);
      line(left, y, right, y, n ? 'minor' : 'grid');
    }
    trace(bottom, totalH / phases, s => s.count, 'sum');
    svg.innerHTML = parts.join('');
  }
  buttons.forEach(button => button.addEventListener('click', () => {
    phases = Number(button.dataset.phase);
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    draw();
  }));
  duty.addEventListener('input', draw);
  if ('ResizeObserver' in window) new ResizeObserver(draw).observe(svg);
  else window.addEventListener('resize', draw);
  draw();
})();
