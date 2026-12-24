// Small DOM widgets: rotary knobs and vertical faders (pointer + keyboard).
export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

export function rgba(hex, a) {
  const h = String(hex).replace('#', '');
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  const r = parseInt(n.slice(0, 2), 16) || 0;
  const g = parseInt(n.slice(2, 4), 16) || 0;
  const b = parseInt(n.slice(4, 6), 16) || 0;
  return `rgba(${r},${g},${b},${a})`;
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

const KNOB_R = 16;
const KNOB_C = 2 * Math.PI * KNOB_R;
const KNOB_ARC = KNOB_C * 0.75;

export function createKnob({ label, value, format, defaultValue = 0, onInput }) {
  let val = clamp(value, 0, 1);
  const root = document.createElement('div');
  root.className = 'knob';
  root.tabIndex = 0;
  root.setAttribute('role', 'slider');
  root.setAttribute('aria-label', label);
  root.innerHTML = `
    <svg viewBox="0 0 44 44" aria-hidden="true">
      <circle class="knob-bg" cx="22" cy="22" r="${KNOB_R}" transform="rotate(135 22 22)" stroke-dasharray="${KNOB_ARC} ${KNOB_C}"></circle>
      <circle class="knob-fill" cx="22" cy="22" r="${KNOB_R}" transform="rotate(135 22 22)" stroke-dasharray="0 ${KNOB_C}"></circle>
      <circle class="knob-cap" cx="22" cy="22" r="10.5"></circle>
      <line class="knob-tick" x1="22" y1="22" x2="22" y2="22"></line>
    </svg>
    <div class="knob-label"></div>
    <div class="knob-val"></div>`;
  const fill = root.querySelector('.knob-fill');
  const tick = root.querySelector('.knob-tick');
  const labelEl = root.querySelector('.knob-label');
  const valEl = root.querySelector('.knob-val');
  labelEl.textContent = label;

  function paint() {
    const ang = (135 + val * 270) * Math.PI / 180;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    fill.setAttribute('stroke-dasharray', `${val * KNOB_ARC} ${KNOB_C}`);
    tick.setAttribute('x1', (22 + dx * 4.5).toFixed(2));
    tick.setAttribute('y1', (22 + dy * 4.5).toFixed(2));
    tick.setAttribute('x2', (22 + dx * 10.5).toFixed(2));
    tick.setAttribute('y2', (22 + dy * 10.5).toFixed(2));
    const text = format(val);
    valEl.textContent = text;
    root.setAttribute('aria-valuemin', '0');
    root.setAttribute('aria-valuemax', '100');
    root.setAttribute('aria-valuenow', String(Math.round(val * 100)));
    root.setAttribute('aria-valuetext', text);
  }

  function apply(next) {
    val = clamp(next, 0, 1);
    paint();
    onInput(val);
  }

  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    root.focus({ preventScroll: true });
    drag = { id: e.pointerId, y: e.clientY, x: e.clientX, start: val };
    try { root.setPointerCapture(e.pointerId); } catch {}
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = (drag.y - e.clientY) + (e.clientX - drag.x) * 0.45;
    const sens = e.shiftKey ? 0.0025 : 0.008;
    apply(drag.start + d * sens);
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    try { root.releasePointerCapture(e.pointerId); } catch {}
  };
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);
  root.addEventListener('dblclick', (e) => { e.preventDefault(); apply(defaultValue); });
  root.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); apply(val + step); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); apply(val - step); }
    else if (e.key === 'Home') { e.preventDefault(); apply(0); }
    else if (e.key === 'End') { e.preventDefault(); apply(1); }
  });
  paint();
  return root;
}

const FADER_H = 144;
const THUMB_H = 12;
const FADER_TRAVEL = 120;

export function createFader({ value, min = 0, max = 1.25, onChange, label = '' }) {
  let val = clamp(value, min, max);
  const root = document.createElement('div');
  root.className = 'vfader';
  root.tabIndex = 0;
  root.setAttribute('role', 'slider');
  root.setAttribute('aria-label', label);
  root.innerHTML = '<div class="vfader-rail"></div><div class="vfader-fill"></div><div class="vfader-thumb"></div>';
  const fill = root.querySelector('.vfader-fill');
  const thumb = root.querySelector('.vfader-thumb');

  function set(next, emit = false) {
    val = clamp(next, min, max);
    const norm = (val - min) / (max - min || 1);
    const y = norm * FADER_TRAVEL;
    thumb.style.bottom = `${6 + y}px`;
    fill.style.height = `${6 + y}px`;
    root.setAttribute('aria-valuemin', String(min));
    root.setAttribute('aria-valuemax', String(max));
    root.setAttribute('aria-valuenow', val.toFixed(2));
    if (emit) onChange(val);
  }

  function fromPointer(e) {
    const r = root.getBoundingClientRect();
    const ratio = clamp((r.bottom - e.clientY) / (r.height || FADER_H), 0, 1);
    set(min + ratio * (max - min), true);
  }
  let dragging = false;
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    root.focus({ preventScroll: true });
    dragging = true;
    try { root.setPointerCapture(e.pointerId); } catch {}
    fromPointer(e);
  });
  root.addEventListener('pointermove', (e) => { if (dragging) fromPointer(e); });
  const stop = (e) => { dragging = false; try { root.releasePointerCapture(e.pointerId); } catch {} };
  root.addEventListener('pointerup', stop);
  root.addEventListener('pointercancel', stop);
  root.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? (max - min) / 10 : (max - min) / 50;
    if (e.key === 'ArrowUp') { e.preventDefault(); set(val + step, true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); set(val - step, true); }
    else if (e.key === 'Home') { e.preventDefault(); set(min, true); }
    else if (e.key === 'End') { e.preventDefault(); set(max, true); }
  });
  set(val, false);
  return { el: root, set: (v) => set(v, false), get value() { return val; } };
}
