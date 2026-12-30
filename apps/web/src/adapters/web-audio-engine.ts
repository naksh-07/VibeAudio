import { EQ_BAND_FREQUENCIES_HZ, type AudioEffectsConfig } from '@vibeaudio/core';
import type { AudioEngineAdapter, AudioTrackMeta, PlaybackSnapshot } from './contracts.ts';

const EQ_FREQUENCIES = [...EQ_BAND_FREQUENCIES_HZ];

/**
 * Web Audio fallback & PWA engine:
 * - Pitch-preserving playbackRate (0.5x – 3.0x)
 * - 5-band peaking EQ (60/230/910/4k/14k Hz) + Voice Boost DynamicsCompressor
 * - StereoPanner L/R Balance + Mono downmix + Volume Boost GainNode (0 to +15 dB) + Brickwall Safety Limiter
 * - Real-time AnalyserNode Skip Silence
 * - Media Session API lockscreen controls (browser/PWA)
 */
export class WebAudioEngine implements AudioEngineAdapter {
  readonly kind = 'web' as const;

  private audio: HTMLAudioElement;
  private rawAudio: HTMLAudioElement;
  private dspAudio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private voiceComp: DynamicsCompressorNode | null = null;
  private panner: StereoPannerNode | null = null;
  private boostGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private silenceTimer: number | null = null;
  private dspAttached = false;
  private currentTrack: AudioTrackMeta | null = null;
  private currentEffects: AudioEffectsConfig | null = null;
  private baseVolume = 1;
  private skipSilenceData: Uint8Array<ArrayBuffer> | null = null;
  private loadSeq = 0;

  private snapshotListeners = new Set<(snap: PlaybackSnapshot) => void>();
  private endListeners = new Set<() => void>();
  private cmdListeners = new Set<
    (cmd: 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward' | 'bookmark' | 'toggleSpeed') => void
  >();

  constructor() {
    this.dspAudio = new Audio();
    this.dspAudio.preload = 'metadata';
    this.rawAudio = new Audio();
    this.rawAudio.preload = 'metadata';
    this.audio = this.rawAudio;
    this.bindAudioEvents(this.dspAudio);
    this.bindAudioEvents(this.rawAudio);
    this.bindMediaSession();
  }

  private bindAudioEvents(el: HTMLAudioElement) {
    const emit = () => {
      if (this.audio === el) this.emitSnapshot();
    };
    el.addEventListener('play', emit);
    el.addEventListener('playing', () => {
      if (this.audio !== el) return;
      this.startSilenceWatcher();
      this.emitSnapshot();
    });
    el.addEventListener('pause', () => {
      if (this.audio !== el) return;
      this.stopSilenceWatcher();
      this.emitSnapshot();
    });
    el.addEventListener('waiting', emit);
    el.addEventListener('canplay', emit);
    el.addEventListener('loadedmetadata', emit);
    el.addEventListener('timeupdate', emit);
    el.addEventListener('ratechange', emit);
    el.addEventListener('ended', () => {
      if (this.audio !== el) return;
      this.stopSilenceWatcher();
      this.endListeners.forEach((fn) => fn());
    });
    el.addEventListener('error', () => {
      if (this.audio !== el) return;
      this.stopSilenceWatcher();
      this.emitSnapshot(el.error?.message || 'Playback error');
    });
  }

  private bindMediaSession() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action
      }
    };
    safeSet('play', () => this.cmdListeners.forEach((fn) => fn('play')));
    safeSet('pause', () => this.cmdListeners.forEach((fn) => fn('pause')));
    safeSet('previoustrack', () => this.cmdListeners.forEach((fn) => fn('prev')));
    safeSet('nexttrack', () => this.cmdListeners.forEach((fn) => fn('next')));
    safeSet('seekbackward', () => this.cmdListeners.forEach((fn) => fn('seekBack')));
    safeSet('seekforward', () => this.cmdListeners.forEach((fn) => fn('seekForward')));
    safeSet('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        this.seekTo(details.seekTime * 1000).catch(() => {});
      }
    });
  }

  private updateMediaMetadata(track: AudioTrackMeta) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.author,
        album: track.chapterName,
        artwork: track.coverUrl ? [{ src: track.coverUrl, sizes: '512x512', type: 'image/jpeg' }] : []
      });
    } catch {
      // Ignore metadata failures
    }
  }

  private ensureDspGraph(enableCors: boolean) {
    if (this.dspAttached || !enableCors) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.sourceNode = this.ctx.createMediaElementSource(this.dspAudio);
      this.eqFilters = EQ_FREQUENCIES.map((freq) => {
        const f = this.ctx!.createBiquadFilter();
        f.type = 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.4;
        f.gain.value = 0;
        return f;
      });
      this.voiceComp = this.ctx.createDynamicsCompressor();
      this.voiceComp.threshold.value = -24;
      this.voiceComp.knee.value = 18;
      this.voiceComp.ratio.value = 1;
      this.voiceComp.attack.value = 0.008;
      this.voiceComp.release.value = 0.16;

      this.panner = this.ctx.createStereoPanner();
      this.panner.pan.value = 0;

      this.boostGain = this.ctx.createGain();
      this.boostGain.gain.value = 1;

      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -3;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.001;
      this.limiter.release.value = 0.1;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.skipSilenceData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      let node: AudioNode = this.sourceNode;
      for (const f of this.eqFilters) {
        node.connect(f);
        node = f;
      }
      node.connect(this.voiceComp);
      this.voiceComp.connect(this.boostGain);
      this.boostGain.connect(this.panner);
      this.panner.connect(this.limiter);
      this.limiter.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.dspAttached = true;

      if (this.currentEffects) {
        this.applyEffects(this.currentEffects).catch(() => {});
      }
    } catch {
      // Keep plain <audio> playback if Web Audio init fails
    }
  }

  private startSilenceWatcher() {
    this.stopSilenceWatcher();
    const level = this.currentEffects?.skipSilence ?? 'off';
    if (level === 'off' || !this.analyser || !this.skipSilenceData) return;

    const threshold = level === 'aggressive' ? 6 : level === 'normal' ? 3.5 : 2;
    const stepSec = level === 'aggressive' ? 0.35 : 0.22;

    this.silenceTimer = window.setInterval(() => {
      if (this.audio.paused || !this.analyser || !this.skipSilenceData) return;
      this.analyser.getByteFrequencyData(this.skipSilenceData);
      let sum = 0;
      for (let i = 0; i < this.skipSilenceData.length; i += 1) {
        sum += this.skipSilenceData[i];
      }
      const avg = sum / this.skipSilenceData.length;
      const trackEndSec =
        this.currentTrack && (this.currentTrack.durationMs ?? 0) > 0
          ? ((this.currentTrack.startOffsetMs ?? 0) + (this.currentTrack.durationMs ?? 0)) / 1000
          : this.audio.duration;
      const safeEndSec = Math.min(this.audio.duration || Infinity, trackEndSec || Infinity);
      if (avg < threshold && Number.isFinite(safeEndSec) && this.audio.currentTime + stepSec < safeEndSec - 0.5) {
        this.audio.currentTime += stepSec;
      }
    }, 180);
  }

  private stopSilenceWatcher() {
    if (this.silenceTimer !== null) {
      window.clearInterval(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  async loadAndPlay(track: AudioTrackMeta, startMs: number, autoPlay: boolean): Promise<void> {
    const seq = ++this.loadSeq;
    const sameSource = this.currentTrack?.url === track.url && Boolean(this.audio.src);
    this.currentTrack = track;
    this.updateMediaMetadata(track);

    const isBlobOrLocal = track.isLocal || track.url.startsWith('blob:') || track.url.startsWith('data:');
    // Route CORS-safe tracks through dspAudio (WebAudio graph) and opaque remote MP3s through rawAudio
    // so a latched MediaElementAudioSourceNode can never silence subsequent non-CORS streams.
    const corsSafe =
      isBlobOrLocal ||
      /(raw\.githack\.com|rawcdn\.githack\.com|cdn\.jsdelivr\.net|archive\.org)/i.test(track.url);
    const targetEl = corsSafe ? this.dspAudio : this.rawAudio;
    const switchedEl = this.audio !== targetEl;
    if (switchedEl) {
      const prevRate = this.audio.playbackRate || 1;
      this.stopSilenceWatcher();
      this.audio.pause();
      this.audio = targetEl;
      this.audio.volume = this.baseVolume;
      this.audio.playbackRate = prevRate;
      this.audio.defaultPlaybackRate = prevRate;
      if ('preservesPitch' in this.audio) {
        (this.audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
      }
    }

    if (!sameSource || switchedEl) {
      if (corsSafe) {
        try {
          this.dspAudio.crossOrigin = 'anonymous';
        } catch {
          // Ignore environments that disallow toggling crossOrigin
        }
      }
      this.audio.src = track.url;
      this.audio.load();
    }

    if (corsSafe) {
      this.ensureDspGraph(true);
    }

    const offsetSec = ((track.startOffsetMs ?? 0) + Math.max(0, startMs)) / 1000;
    const seekWhenReady = () => {
      if (seq !== this.loadSeq) return;
      try {
        this.audio.currentTime = offsetSec;
      } catch {
        // Retry once metadata loads
      }
    };

    if (this.audio.readyState >= 1) {
      seekWhenReady();
    } else {
      this.audio.addEventListener('loadedmetadata', seekWhenReady, { once: true });
    }

    if (autoPlay && seq === this.loadSeq) {
      await this.play();
    } else {
      this.emitSnapshot();
    }
  }

  async play(): Promise<void> {
    if (this.audio === this.dspAudio && this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    try {
      await this.audio.play();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') return;
      this.emitSnapshot(err instanceof Error ? err.message : 'Unable to start playback');
    }
  }

  async pause(): Promise<void> {
    this.audio.pause();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    this.emitSnapshot();
  }

  async seekTo(ms: number): Promise<void> {
    const base = this.currentTrack?.startOffsetMs ?? 0;
    const targetSec = Math.max(0, (base + ms) / 1000);
    if (Number.isFinite(targetSec)) {
      this.audio.currentTime = targetSec;
      this.emitSnapshot();
    }
  }

  async setSpeed(speed: number, _pitchRatio = 1): Promise<void> {
    const clamped = Math.min(3.0, Math.max(0.5, speed));
    this.audio.playbackRate = clamped;
    this.audio.defaultPlaybackRate = clamped;
    // HTMLAudioElement cannot shift pitch independently of speed without resampling; keep preservesPitch true
    if ('preservesPitch' in this.audio) {
      (this.audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
    }
    this.emitSnapshot();
  }

  async previewSeek(deltaMs: number): Promise<void> {
    const snap = this.getSnapshot();
    await this.seekTo(Math.max(0, snap.positionMs + deltaMs));
  }

  async setVolume(volume: number): Promise<void> {
    if (!Number.isFinite(volume)) return;
    this.baseVolume = Math.min(1, Math.max(0, volume));
    this.audio.volume = this.baseVolume;
  }

  async applyEffects(config: AudioEffectsConfig): Promise<void> {
    this.currentEffects = config;
    if (this.ctx && this.dspAttached) {
      const now = this.ctx.currentTime;
      this.eqFilters.forEach((f, idx) => {
        f.gain.setTargetAtTime(config.bands[idx] ?? 0, now, 0.04);
      });
      if (this.voiceComp) {
        this.voiceComp.ratio.setTargetAtTime(config.voiceBoost ? 3.5 : 1, now, 0.05);
        this.voiceComp.threshold.setTargetAtTime(config.voiceBoost ? -26 : 0, now, 0.05);
      }
      if (this.panner) {
        this.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, config.balance || 0)), now, 0.04);
        this.panner.channelCount = config.mono ? 1 : 2;
        this.panner.channelCountMode = config.mono ? 'explicit' : 'max';
      }
      if (this.boostGain) {
        const linear = Math.pow(10, Math.max(0, Math.min(15, config.volumeBoostDb)) / 20);
        this.boostGain.gain.setTargetAtTime(linear, now, 0.04);
      }
    }
    if (!this.audio.paused) {
      this.startSilenceWatcher();
    }
  }

  getSnapshot(): PlaybackSnapshot {
    const base = this.currentTrack?.startOffsetMs ?? 0;
    const rawPosMs = (this.audio.currentTime || 0) * 1000;
    const rawDurMs = Number.isFinite(this.audio.duration) ? this.audio.duration * 1000 : 0;
    const trackDurMs = this.currentTrack?.durationMs || Math.max(0, rawDurMs - base);
    return {
      isPlaying: !this.audio.paused && !this.audio.ended,
      isBuffering: this.audio.readyState < 3 && !this.audio.paused,
      positionMs: Math.max(0, rawPosMs - base),
      durationMs: Math.max(0, trackDurMs),
      speed: this.audio.playbackRate || 1,
      chapterIndex: this.currentTrack?.chapterIndex ?? 0,
      error: null
    };
  }

  private emitSnapshot(errorMsg: string | null = null) {
    const snap = { ...this.getSnapshot(), error: errorMsg };
    this.snapshotListeners.forEach((fn) => fn(snap));
  }

  subscribe(listener: (snap: PlaybackSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    listener(this.getSnapshot());
    return () => this.snapshotListeners.delete(listener);
  }

  onChapterEnded(listener: () => void): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  onRemoteCommand(
    listener: (cmd: 'play' | 'pause' | 'next' | 'prev' | 'seekBack' | 'seekForward' | 'bookmark' | 'toggleSpeed') => void
  ): () => void {
    this.cmdListeners.add(listener);
    return () => this.cmdListeners.delete(listener);
  }

  dispose(): void {
    this.stopSilenceWatcher();
    this.dspAudio.pause();
    this.dspAudio.src = '';
    this.rawAudio.pause();
    this.rawAudio.src = '';
    this.snapshotListeners.clear();
    this.endListeners.clear();
    this.cmdListeners.clear();
    this.ctx?.close().catch(() => {});
  }
}
