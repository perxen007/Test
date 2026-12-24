// Gemeinsamer Video-Baustein für Video-Reiter, Video-Manöververgleich und die Videos unter den Karten im Vergleich:
// Datei laden/freigeben (ohne Speicherlecks, ohne Wettlauf bei schnellem Umschalten), an eine Stelle springen,
// „kein Video“-Hinweis, und eine gemeinsame Uhr, die mehrere Videos synchron laufen lässt.

export class VideoClip {
  constructor(el, note = null) { this.el = el; this.note = note; this.v = null; this.url = null; this.run = 0; }
  get loaded() { return !!this.url; }
  // Datei laden. true = geladen, false = auf diesem Gerät nicht gespeichert, null = inzwischen etwas anderes gewählt
  async load(v, getBlob, onMeta) {
    const run = ++this.run; this.v = v;
    const blob = v ? await getBlob(v) : null;
    if (run !== this.run) return null;
    this.free();
    if (!blob) { this.el.removeAttribute('src'); this.el.load(); return false; }
    this.url = URL.createObjectURL(blob); this.el.src = this.url;
    if (onMeta) this.el.addEventListener('loadedmetadata', () => { if (run === this.run) onMeta(this.el); }, { once: true });
    return true;
  }
  free() { if (this.url) { URL.revokeObjectURL(this.url); this.url = null; } }
  unload() { this.run++; this.pause(); this.free(); this.v = null; this.el.removeAttribute('src'); this.el.load(); }
  // Stelle sec (Sekunden im Video) zeigen. Außerhalb des Videos: anhalten und Hinweis zeigen. Gibt zurück, ob Video läuft.
  show(sec, seek = false, dur = null) {
    const len = dur ?? (this.v?.duration || this.el.duration || 0);
    const ok = this.loaded && Number.isFinite(sec) && sec >= 0 && sec <= len;
    if (this.note) this.note.hidden = ok;
    if (ok && this.el.readyState >= 1 && (seek || Math.abs(this.el.currentTime - sec) > 0.35)) this.el.currentTime = sec;
    if (!ok) this.pause();
    return ok;
  }
  get visible() { return !this.note || this.note.hidden; }
  play(rate) { if (rate) this.el.playbackRate = rate; if (this.loaded && this.visible && this.el.paused) this.el.play().catch(() => {}); }
  pause() { if (!this.el.paused) this.el.pause(); }
}

// Gemeinsame Uhr: r läuft von r0 mit rate bis len; onFrame(r) je Bild, onEnd(len) am Ende
export class SyncClock {
  constructor(onFrame, onEnd) { this.onFrame = onFrame; this.onEnd = onEnd; this.raf = null; this.running = false; }
  start(r0, rate, len) {
    this.stop(); this.running = true;
    const t0 = performance.now();
    const step = () => {
      if (!this.running) return;
      const r = r0 + (performance.now() - t0) / 1000 * rate;
      if (r >= len) { this.stop(); this.onEnd(len); return; }
      this.onFrame(r);
      if (this.running) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  stop() { this.running = false; if (this.raf) cancelAnimationFrame(this.raf); this.raf = null; }
}
