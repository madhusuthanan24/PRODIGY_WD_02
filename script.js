/**
 * ChronoX — Premium Stopwatch · script.js
 * =========================================
 * Architecture:
 *  - StopwatchEngine  → pure timing logic (no DOM)
 *  - SoundEngine      → Web Audio API click/tick sounds
 *  - UIController     → all DOM manipulation
 *  - StorageManager   → localStorage persistence
 *  - App              → wires everything together + keyboard shortcuts
 *
 * Performance:
 *  - requestAnimationFrame for rendering loop
 *  - DOM writes batched; only update when displayed value changes
 *  - SVG ring updated via stroke-dashoffset (GPU-composited)
 */

'use strict';

/* ================================================================
   1. STOPWATCH ENGINE
   Pure timing class — no DOM dependency, easy to unit-test.
   ================================================================ */
class StopwatchEngine {
  constructor() {
    this._startTime    = 0;   // performance.now() at last start
    this._accumulated  = 0;   // ms accumulated across pauses
    this._lapMark      = 0;   // accumulated ms at last lap
    this._running      = false;
    this._laps         = [];  // array of { lapMs, totalMs }
  }

  /* ── Getters ── */
  get isRunning()   { return this._running; }
  get laps()        { return this._laps; }
  get lapCount()    { return this._laps.length; }

  /**
   * Current total elapsed milliseconds (live, even while running).
   */
  get totalMs() {
    if (this._running) {
      return this._accumulated + (performance.now() - this._startTime);
    }
    return this._accumulated;
  }

  /**
   * Elapsed ms since last lap (or since start if no laps).
   */
  get currentLapMs() {
    return this.totalMs - this._lapMark;
  }

  /* ── Actions ── */
  start() {
    if (this._running) return;
    this._startTime = performance.now();
    this._running   = true;
  }

  pause() {
    if (!this._running) return;
    this._accumulated += performance.now() - this._startTime;
    this._running = false;
  }

  reset() {
    this._running     = false;
    this._accumulated = 0;
    this._startTime   = 0;
    this._lapMark     = 0;
    this._laps        = [];
  }

  /**
   * Record a lap entry. Returns the new lap object.
   * @returns {{ number: number, lapMs: number, totalMs: number }}
   */
  recordLap() {
    if (!this._running) return null;
    const total  = this.totalMs;
    const lapMs  = total - this._lapMark;
    this._lapMark = total;
    const entry  = { number: this._laps.length + 1, lapMs, totalMs: total };
    this._laps.push(entry);
    return entry;
  }

  /* ── Serialization for localStorage ── */
  serialize() {
    return {
      accumulated: this.totalMs,  // save as if paused
      running:     this._running,
      lapMark:     this._lapMark,
      laps:        this._laps,
    };
  }

  deserialize(data) {
    if (!data) return;
    this._accumulated = data.accumulated ?? 0;
    this._lapMark     = data.lapMark     ?? 0;
    this._laps        = data.laps        ?? [];
    this._running     = false; // always restore as paused for safety
  }
}


/* ================================================================
   2. SOUND ENGINE
   Generates subtle click/tick sounds using the Web Audio API.
   No external files required.
   ================================================================ */
class SoundEngine {
  constructor() {
    this._ctx   = null;
    this._muted = false;
  }

  _ensureContext() {
    if (!this._ctx) {
      this._ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
    // Resume if suspended (browser autoplay policy)
    if (this._ctx.state === 'suspended') this._ctx.resume();
  }

  /**
   * Plays a short transient click sound.
   * @param {'start'|'pause'|'lap'|'reset'} type
   */
  play(type) {
    if (this._muted) return;
    try {
      this._ensureContext();
      const ctx = this._ctx;
      const now = ctx.currentTime;

      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      switch (type) {
        case 'start':
          osc.type = 'sine';
          osc.frequency.setValueAtTime(880, now);
          osc.frequency.exponentialRampToValueAtTime(440, now + 0.08);
          gain.gain.setValueAtTime(0.18, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
          osc.start(now);
          osc.stop(now + 0.12);
          break;

        case 'pause':
          osc.type = 'sine';
          osc.frequency.setValueAtTime(440, now);
          osc.frequency.exponentialRampToValueAtTime(220, now + 0.10);
          gain.gain.setValueAtTime(0.15, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
          osc.start(now);
          osc.stop(now + 0.15);
          break;

        case 'lap':
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(1046, now);
          gain.gain.setValueAtTime(0.12, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
          osc.start(now);
          osc.stop(now + 0.10);
          break;

        case 'reset':
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(300, now);
          osc.frequency.exponentialRampToValueAtTime(100, now + 0.20);
          gain.gain.setValueAtTime(0.10, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
          osc.start(now);
          osc.stop(now + 0.22);
          break;

        default:
          osc.stop(now);
          break;
      }
    } catch (err) {
      // Audio not available — fail silently
    }
  }

  toggle() {
    this._muted = !this._muted;
    return this._muted;
  }
}


/* ================================================================
   3. STORAGE MANAGER
   Wraps localStorage with JSON serialization and error handling.
   ================================================================ */
class StorageManager {
  static KEY_STATE = 'chronox_state';
  static KEY_THEME = 'chronox_theme';

  static save(engine) {
    try {
      localStorage.setItem(this.KEY_STATE, JSON.stringify(engine.serialize()));
    } catch (_) { /* storage full or unavailable */ }
  }

  static load(engine) {
    try {
      const raw = localStorage.getItem(this.KEY_STATE);
      if (raw) engine.deserialize(JSON.parse(raw));
    } catch (_) { /* malformed JSON */ }
  }

  static clearState() {
    try { localStorage.removeItem(this.KEY_STATE); } catch (_) {}
  }

  static saveTheme(theme) {
    try { localStorage.setItem(this.KEY_THEME, theme); } catch (_) {}
  }

  static loadTheme() {
    try { return localStorage.getItem(this.KEY_THEME) || 'dark'; } catch (_) { return 'dark'; }
  }
}


/* ================================================================
   4. UI CONTROLLER
   All DOM reads/writes live here. Keeps script.js clean.
   ================================================================ */
class UIController {
  constructor() {
    /* Cache DOM references once */
    this.timeMain      = document.getElementById('time-main');
    this.timeMs        = document.getElementById('time-ms');
    this.ringProgress  = document.getElementById('ring-progress');
    this.ringWrapper   = document.querySelector('.ring-wrapper');
    this.statusBadge   = document.getElementById('status-badge');
    this.statusDot     = document.getElementById('status-dot');
    this.statusText    = document.getElementById('status-text');
    this.btnStart      = document.getElementById('btn-start');
    this.btnStartText  = document.getElementById('btn-start-text');
    this.playIcon      = document.getElementById('play-icon');
    this.pauseIcon     = document.getElementById('pause-icon');
    this.btnLap        = document.getElementById('btn-lap');
    this.btnReset      = document.getElementById('btn-reset');
    this.lapBody       = document.getElementById('lap-body');
    this.lapEmpty      = document.getElementById('lap-empty');
    this.lapTable      = document.getElementById('lap-table');
    this.statLaps      = document.getElementById('stat-laps');
    this.statBest      = document.getElementById('stat-best');
    this.statWorst     = document.getElementById('stat-worst');
    this.statAvg       = document.getElementById('stat-avg');
    this.btnClearLaps  = document.getElementById('btn-clear-laps');
    this.themeToggle   = document.getElementById('theme-toggle');
    this.themeIcon     = this.themeToggle.querySelector('.theme-icon');

    /* Progress ring circumference (2πr, r=130) */
    this.CIRCUMFERENCE = 2 * Math.PI * 130;   // ≈ 816.81
    this.ringProgress.style.strokeDasharray = this.CIRCUMFERENCE;

    /* Track last-rendered values to skip unchanged DOM writes */
    this._lastTimeMain = '';
    this._lastTimeMs   = '';
    this._lastOffset   = -1;

    /* Inject SVG gradient def */
    this._injectSvgGradient();

    /* Render tick marks */
    this._renderTickMarks();
  }

  /* ── SVG Defs: gradient for ring ── */
  _injectSvgGradient() {
    const svg  = document.querySelector('.progress-ring');
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    defs.innerHTML = `
      <linearGradient id="ringGradient" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%"   stop-color="#a855f7"/>
        <stop offset="50%"  stop-color="#6366f1"/>
        <stop offset="100%" stop-color="#06b6d4"/>
      </linearGradient>
    `;
    svg.insertBefore(defs, svg.firstChild);
  }

  /* ── Render 60 small tick marks around the ring ── */
  _renderTickMarks() {
    const group  = document.getElementById('tick-marks');
    const cx = 150, cy = 150, r = 142;
    for (let i = 0; i < 60; i++) {
      const angle  = (i / 60) * 2 * Math.PI - Math.PI / 2;
      const isMajor = i % 5 === 0;
      const len    = isMajor ? 8 : 4;
      const x1 = cx + (r - len) * Math.cos(angle);
      const y1 = cy + (r - len) * Math.sin(angle);
      const x2 = cx + r * Math.cos(angle);
      const y2 = cy + r * Math.sin(angle);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', x1.toFixed(2));
      line.setAttribute('y1', y1.toFixed(2));
      line.setAttribute('x2', x2.toFixed(2));
      line.setAttribute('y2', y2.toFixed(2));
      line.setAttribute('stroke', isMajor ? 'rgba(168,85,247,0.5)' : 'rgba(255,255,255,0.12)');
      line.setAttribute('stroke-width', isMajor ? '2' : '1');
      line.setAttribute('stroke-linecap', 'round');
      group.appendChild(line);
    }
  }

  /* ── Time Formatting Helpers ── */

  /**
   * Formats milliseconds → { main: "HH:MM:SS", ms: ".mmm" }
   * @param {number} ms
   */
  static formatTime(ms) {
    const total   = Math.floor(ms);
    const millis  = total % 1000;
    const seconds = Math.floor(total / 1000) % 60;
    const minutes = Math.floor(total / 60000) % 60;
    const hours   = Math.floor(total / 3600000);

    const pad2 = n => String(n).padStart(2, '0');
    const pad3 = n => String(n).padStart(3, '0');

    const main  = `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
    const msStr = `.${pad3(millis)}`;
    return { main, ms: msStr };
  }

  /**
   * Formats ms → compact string for lap table (MM:SS.mmm)
   */
  static formatLapTime(ms) {
    const total   = Math.floor(ms);
    const millis  = total % 1000;
    const seconds = Math.floor(total / 1000) % 60;
    const minutes = Math.floor(total / 60000);
    const pad2 = n => String(n).padStart(2, '0');
    const pad3 = n => String(n).padStart(3, '0');
    return `${pad2(minutes)}:${pad2(seconds)}.${pad3(millis)}`;
  }

  /**
   * Formats delta ms → "+MM:SS.mmm" or "-MM:SS.mmm"
   */
  static formatDelta(ms) {
    const sign = ms >= 0 ? '+' : '−';
    return sign + UIController.formatLapTime(Math.abs(ms));
  }

  /* ── Render: Timer digits ── */
  updateTimer(totalMs) {
    const { main, ms } = UIController.formatTime(totalMs);

    // Only write to DOM if string value changed
    if (main !== this._lastTimeMain) {
      this.timeMain.textContent = main;
      this._lastTimeMain = main;
    }
    if (ms !== this._lastTimeMs) {
      this.timeMs.textContent = ms;
      this._lastTimeMs = ms;
    }

    // Update progress ring (rotates once per 60 seconds)
    const secondsInMinute = (totalMs / 1000) % 60;
    const fraction  = secondsInMinute / 60;
    const offset    = Math.round(this.CIRCUMFERENCE * (1 - fraction));
    if (offset !== this._lastOffset) {
      this.ringProgress.style.strokeDashoffset = offset;
      this._lastOffset = offset;
    }
  }

  /* ── Render: Running state changes ── */
  setRunningState(isRunning) {
    this.ringWrapper.classList.toggle('running', isRunning);
    this.statusBadge.classList.toggle('running', isRunning);
    this.statusBadge.classList.toggle('paused', !isRunning);
    this.statusBadge.classList.remove('reset');
    this.statusText.textContent = isRunning ? 'Running' : 'Paused';

    // Toggle play/pause icons
    this.playIcon.classList.toggle('hidden', isRunning);
    this.pauseIcon.classList.toggle('hidden', !isRunning);
    this.btnStartText.textContent = isRunning ? 'Pause' : 'Resume';
    this.btnStart.classList.toggle('running', isRunning);
    this.btnStart.setAttribute('aria-label', isRunning ? 'Pause stopwatch' : 'Resume stopwatch');

    // Lap button only active while running
    this.btnLap.disabled = !isRunning;
  }

  /* ── Render: Reset state ── */
  setResetState() {
    this.ringWrapper.classList.remove('running');
    this.statusBadge.classList.remove('running', 'paused');
    this.statusBadge.classList.add('reset');
    this.statusText.textContent = 'Ready';

    this.playIcon.classList.remove('hidden');
    this.pauseIcon.classList.add('hidden');
    this.btnStartText.textContent = 'Start';
    this.btnStart.classList.remove('running');
    this.btnStart.setAttribute('aria-label', 'Start stopwatch');

    this.btnLap.disabled   = true;
    this.btnReset.disabled = true;

    // Zero out display
    this.timeMain.textContent = '00:00:00';
    this.timeMs.textContent   = '.000';
    this._lastTimeMain = '';
    this._lastTimeMs   = '';
    this.ringProgress.style.strokeDashoffset = this.CIRCUMFERENCE;
    this._lastOffset = -1;
  }

  /* ── Render: Lap table ── */

  /**
   * Rebuilds the complete lap history DOM from the engine laps array.
   * Called on page load (after restoring state) and after clear.
   * For new laps, use addLapRow() which is cheaper.
   * @param {Array} laps
   */
  rebuildLapTable(laps) {
    this.lapBody.innerHTML = '';
    if (laps.length === 0) {
      this._showLapEmpty(true);
      this.btnClearLaps.style.display = 'none';
      return;
    }
    this._showLapEmpty(false);
    this.btnClearLaps.style.display = '';

    const { fastestIdx, slowestIdx } = this._getLapExtremes(laps);
    laps.forEach((lap, i) => {
      const prevLapMs = i > 0 ? laps[i - 1].lapMs : null;
      const row = this._buildRow(lap, i, fastestIdx, slowestIdx, prevLapMs, laps);
      this.lapBody.appendChild(row);
    });

    this._updateStats(laps);
  }

  /**
   * Prepend a single new lap row (most recent first) — O(1).
   * Also refreshes fastest/slowest highlighting.
   * @param {object} lap    new lap entry
   * @param {Array}  allLaps full laps array
   */
  addLapRow(lap, allLaps) {
    this._showLapEmpty(false);
    this.btnClearLaps.style.display = '';

    // Rebuild entire table (we need to re-highlight fastest/slowest anyway)
    this.rebuildLapTable(allLaps);

    // Scroll to bottom (laps shown newest-last)
    const wrapper = document.querySelector('.lap-list-wrapper');
    wrapper.scrollTop = wrapper.scrollHeight;
  }

  /* ── Private: build a single <tr> ── */
  _buildRow(lap, index, fastestIdx, slowestIdx, prevLapMs, allLaps) {
    const tr = document.createElement('tr');
    tr.setAttribute('data-lap', lap.number);

    const isFastest = index === fastestIdx && allLaps.length > 1;
    const isSlowest = index === slowestIdx && allLaps.length > 1;

    if (isFastest) tr.classList.add('fastest');
    if (isSlowest) tr.classList.add('slowest');

    // Delta from previous lap
    let deltaHtml = '<span style="color:var(--text-muted)">—</span>';
    if (prevLapMs !== null) {
      const delta = lap.lapMs - prevLapMs;
      const cls   = delta >= 0 ? 'delta-positive' : 'delta-negative';
      deltaHtml   = `<span class="${cls}">${UIController.formatDelta(delta)}</span>`;
    }

    // Badge for fastest / slowest
    let badge = '';
    if (isFastest) badge = '<span class="lap-badge best">Best</span>';
    if (isSlowest) badge = '<span class="lap-badge worst">Slow</span>';

    tr.innerHTML = `
      <td><span class="lap-num">#${lap.number}</span>${badge}</td>
      <td>${UIController.formatLapTime(lap.lapMs)}</td>
      <td>${UIController.formatLapTime(lap.totalMs)}</td>
      <td>${deltaHtml}</td>
    `;
    return tr;
  }

  /* ── Private: find fastest/slowest indices ── */
  _getLapExtremes(laps) {
    if (laps.length === 0) return { fastestIdx: -1, slowestIdx: -1 };
    let fastestIdx = 0, slowestIdx = 0;
    laps.forEach((lap, i) => {
      if (lap.lapMs < laps[fastestIdx].lapMs) fastestIdx = i;
      if (lap.lapMs > laps[slowestIdx].lapMs) slowestIdx = i;
    });
    return { fastestIdx, slowestIdx };
  }

  /* ── Private: show/hide empty state ── */
  _showLapEmpty(show) {
    this.lapEmpty.style.display = show ? '' : 'none';
    this.lapTable.style.display = show ? 'none' : '';
  }

  /* ── Render: Stats cards ── */
  _updateStats(laps) {
    const count = laps.length;
    this.statLaps.textContent = count;

    if (count === 0) {
      this.statBest.textContent  = '—';
      this.statWorst.textContent = '—';
      this.statAvg.textContent   = '—';
      return;
    }

    const { fastestIdx, slowestIdx } = this._getLapExtremes(laps);
    this.statBest.textContent  = UIController.formatLapTime(laps[fastestIdx].lapMs);
    this.statWorst.textContent = UIController.formatLapTime(laps[slowestIdx].lapMs);

    const avgMs = laps.reduce((sum, l) => sum + l.lapMs, 0) / count;
    this.statAvg.textContent = UIController.formatLapTime(avgMs);
  }

  updateStats(laps) {
    this._updateStats(laps);
  }

  /* ── Render: Theme ── */
  setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    this.themeIcon.textContent = theme === 'dark' ? '🌙' : '☀️';
    this.themeToggle.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`);
  }

  /* ── Render: Reset button visibility ── */
  setResetEnabled(enabled) {
    this.btnReset.disabled = !enabled;
  }
}


/* ================================================================
   5. APP
   Wires engine, UI, storage, and event listeners together.
   ================================================================ */
class App {
  constructor() {
    this.engine  = new StopwatchEngine();
    this.ui      = new UIController();
    this.sound   = new SoundEngine();
    this._rafId  = null;       // requestAnimationFrame handle
    this._theme  = 'dark';

    this._init();
  }

  _init() {
    /* Restore persisted state */
    StorageManager.load(this.engine);
    this._theme = StorageManager.loadTheme();
    this.ui.setTheme(this._theme);

    /* Render initial timer value */
    this.ui.updateTimer(this.engine.totalMs);

    /* Restore UI to paused state if time was running before */
    if (this.engine.totalMs > 0) {
      this.ui.btnStartText.textContent = 'Resume';
      this.ui.playIcon.classList.remove('hidden');
      this.ui.pauseIcon.classList.add('hidden');
      this.ui.statusText.textContent = 'Paused';
      this.ui.statusBadge.classList.add('paused');
      this.ui.setResetEnabled(true);
      this.ui.btnLap.disabled = true;
    } else {
      this.ui.setResetState();
    }

    /* Rebuild lap table from restored data */
    this.ui.rebuildLapTable(this.engine.laps);

    /* Bind events */
    this._bindEvents();
  }

  /* ── Event Bindings ── */
  _bindEvents() {
    this.ui.btnStart.addEventListener('click', () => this._toggleStartPause());
    this.ui.btnLap.addEventListener('click',   () => this._recordLap());
    this.ui.btnReset.addEventListener('click', () => this._reset());
    this.ui.btnClearLaps.addEventListener('click', () => this._clearLaps());
    this.ui.themeToggle.addEventListener('click', () => this._toggleTheme());

    /* Keyboard shortcuts */
    document.addEventListener('keydown', (e) => {
      // Ignore if user is focused in an input/textarea
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

      switch (e.code) {
        case 'Space':
          e.preventDefault();     // prevent page scroll
          this._toggleStartPause();
          break;
        case 'KeyR':
          this._reset();
          break;
        case 'KeyL':
          if (!this.ui.btnLap.disabled) this._recordLap();
          break;
        case 'KeyT':
          this._toggleTheme();
          break;
      }
    });

    /* Auto-save state every second to localStorage */
    setInterval(() => {
      if (this.engine.totalMs > 0) StorageManager.save(this.engine);
    }, 1000);
  }

  /* ── Actions ── */

  _toggleStartPause() {
    if (this.engine.isRunning) {
      this._pause();
    } else {
      this._start();
    }
  }

  _start() {
    this.engine.start();
    this.ui.setRunningState(true);
    this.ui.setResetEnabled(false);   // can't reset while running
    this.sound.play('start');
    this._startRenderLoop();
  }

  _pause() {
    this.engine.pause();
    this.ui.setRunningState(false);
    this.ui.setResetEnabled(true);
    this.sound.play('pause');
    this._stopRenderLoop();
    // Do a final render pass to make sure display is accurate
    this.ui.updateTimer(this.engine.totalMs);
    StorageManager.save(this.engine);
  }

  _reset() {
    if (this.engine.isRunning) this.engine.pause();
    this._stopRenderLoop();
    this.engine.reset();
    this.ui.setResetState();
    this.ui.rebuildLapTable([]);
    this.sound.play('reset');
    StorageManager.clearState();
  }

  _recordLap() {
    const lap = this.engine.recordLap();
    if (!lap) return;
    this.ui.addLapRow(lap, this.engine.laps);
    this.sound.play('lap');
    StorageManager.save(this.engine);
  }

  _clearLaps() {
    // Keep timer running but clear laps
    this.engine._laps = [];
    this.engine._lapMark = this.engine.totalMs;
    this.ui.rebuildLapTable([]);
    StorageManager.save(this.engine);
  }

  _toggleTheme() {
    this._theme = this._theme === 'dark' ? 'light' : 'dark';
    this.ui.setTheme(this._theme);
    StorageManager.saveTheme(this._theme);
  }

  /* ── RAF Render Loop ── */

  _startRenderLoop() {
    if (this._rafId !== null) return;  // already running
    const tick = () => {
      this.ui.updateTimer(this.engine.totalMs);
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _stopRenderLoop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }
}

/* ================================================================
   6. BOOTSTRAP — instantiate the App on DOMContentLoaded
   ================================================================ */
document.addEventListener('DOMContentLoaded', () => {
  window._chronoX = new App();
});
