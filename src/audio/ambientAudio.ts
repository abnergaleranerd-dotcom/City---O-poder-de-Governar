/**
 * 100% procedural, camera-spatialized Web Audio API urban soundscape:
 * - Altitude-sensitive breeze & foliage wind
 * - Proximity-attenuated street traffic hum
 * - Plaza fountain / waterfront water shimmer
 * - Soft pedestrian plaza murmur & stereo-panned daytime birdsong
 * Zero external audio files — zero 404s. Only initializes after explicit user enable.
 */

export interface SpatialAudioContext {
  enabled: boolean;
  volume: number;
  hourOfDay: number;
  dt: number;
  greenTiles: number;
  cameraHeight?: number;
  nearbyVehicles?: number;
  nearbyPedestrians?: number;
  nearFountainOrWater?: boolean;
  isPaused?: boolean;
}

export interface SpatialAudioMix {
  masterGain: number;
  proximityFactor: number;
  windFreqHz: number;
  windGain: number;
  trafficGain: number;
  waterGain: number;
  crowdGain: number;
  birdIntervalSec: number;
  isDay: boolean;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function computeSpatialAudioMix(ctx: SpatialAudioContext): SpatialAudioMix {
  const safeVol = clamp01(Number.isFinite(ctx.volume) ? ctx.volume : 0.45);
  const cameraHeight = Number.isFinite(ctx.cameraHeight) ? Math.max(1, ctx.cameraHeight!) : 12;
  const proximityFactor = Math.min(1.0, Math.max(0.12, 1 - (cameraHeight - 4) / 26));
  const isDay = ctx.hourOfDay >= 6.5 && ctx.hourOfDay <= 18.5;
  const nearbyVehicles = Math.max(0, ctx.nearbyVehicles ?? 2);
  const nearbyPedestrians = Math.max(0, ctx.nearbyPedestrians ?? 3);
  const pauseAtten = ctx.isPaused ? 0.22 : 1.0;

  if (!ctx.enabled) {
    return {
      masterGain: 0,
      proximityFactor,
      windFreqHz: 480,
      windGain: 0,
      trafficGain: 0,
      waterGain: 0,
      crowdGain: 0,
      birdIntervalSec: 999,
      isDay,
    };
  }

  const windFreqHz = (isDay ? 560 : 410) + Math.min(240, cameraHeight * 7.5);
  const windGain = (isDay ? 0.26 : 0.2) + (1 - proximityFactor) * 0.16;
  const trafficGain =
    (isDay ? 0.075 : 0.03) * Math.min(1, nearbyVehicles / 5) * proximityFactor * pauseAtten;
  const waterGain = (ctx.nearFountainOrWater ? 0.15 : 0.0) * proximityFactor;
  const crowdGain =
    (isDay ? 0.065 : 0.018) * Math.min(1, nearbyPedestrians / 8) * proximityFactor * pauseAtten;
  const birdIntervalSec =
    isDay && ctx.greenTiles > 0
      ? Math.max(2.6, 5.2 - Math.min(2.2, ctx.greenTiles * 0.25))
      : 999;

  return {
    masterGain: safeVol * 0.68,
    proximityFactor,
    windFreqHz,
    windGain,
    trafficGain,
    waterGain,
    crowdGain,
    birdIntervalSec,
    isDay,
  };
}

class ProceduralAmbientAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private humGain: GainNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private waterGain: GainNode | null = null;
  private crowdFilter: BiquadFilterNode | null = null;
  private crowdGain: GainNode | null = null;
  private birdTimer = 0;
  private chirpCount = 0;
  private active = false;

  private ensureContext(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;
      this.masterGain.connect(this.ctx.destination);

      // Soft pink noise buffer reused across wind, water shimmer, and crowd murmur
      const sampleRate = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sampleRate * 2, sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.04;
      }

      // 1. Wind / foliage layer
      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = buf;
      noiseSrc.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'lowpass';
      this.windFilter.frequency.value = 540;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.28;
      noiseSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.masterGain);
      noiseSrc.start();

      // 2. Water / fountain shimmer layer
      const waterSrc = this.ctx.createBufferSource();
      waterSrc.buffer = buf;
      waterSrc.loop = true;
      this.waterFilter = this.ctx.createBiquadFilter();
      this.waterFilter.type = 'bandpass';
      this.waterFilter.frequency.value = 1280;
      this.waterFilter.Q.value = 1.4;
      this.waterGain = this.ctx.createGain();
      this.waterGain.gain.value = 0;
      waterSrc.connect(this.waterFilter);
      this.waterFilter.connect(this.waterGain);
      this.waterGain.connect(this.masterGain);
      waterSrc.start(0, 0.37);

      // 3. Distant plaza murmur layer
      const crowdSrc = this.ctx.createBufferSource();
      crowdSrc.buffer = buf;
      crowdSrc.loop = true;
      this.crowdFilter = this.ctx.createBiquadFilter();
      this.crowdFilter.type = 'bandpass';
      this.crowdFilter.frequency.value = 720;
      this.crowdFilter.Q.value = 0.9;
      this.crowdGain = this.ctx.createGain();
      this.crowdGain.gain.value = 0;
      crowdSrc.connect(this.crowdFilter);
      this.crowdFilter.connect(this.crowdGain);
      this.crowdGain.connect(this.masterGain);
      crowdSrc.start(0, 0.85);

      // 4. Gentle distant urban traffic hum
      const humOsc = this.ctx.createOscillator();
      humOsc.type = 'sine';
      humOsc.frequency.value = 72;
      this.humGain = this.ctx.createGain();
      this.humGain.gain.value = 0.04;
      humOsc.connect(this.humGain);
      this.humGain.connect(this.masterGain);
      humOsc.start();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return true;
  }

  private triggerBirdChirp(volume: number, proximity: number): void {
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    this.chirpCount += 1;
    const baseFreq = 1950 + ((this.chirpCount * 173) % 720);
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.32, now + 0.08);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.95, now + 0.16);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.042 * volume * Math.max(0.4, proximity), now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(g);
    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.sin(this.chirpCount * 1.9) * 0.65;
      g.connect(panner);
      panner.connect(this.masterGain);
    } else {
      g.connect(this.masterGain);
    }
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public updateSpatial(spatialCtx: SpatialAudioContext): void {
    const mix = computeSpatialAudioMix(spatialCtx);
    if (!spatialCtx.enabled) {
      if (this.active && this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
      }
      this.active = false;
      return;
    }

    if (!this.ensureContext() || !this.ctx || !this.masterGain) return;
    this.active = true;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(mix.masterGain, now, 0.2);

    if (this.windFilter && this.windGain && this.humGain) {
      this.windFilter.frequency.setTargetAtTime(mix.windFreqHz, now, 0.45);
      this.windGain.gain.setTargetAtTime(mix.windGain, now, 0.45);
      this.humGain.gain.setTargetAtTime(mix.trafficGain, now, 0.35);
    }
    if (this.waterGain) {
      this.waterGain.gain.setTargetAtTime(mix.waterGain, now, 0.35);
    }
    if (this.crowdGain) {
      this.crowdGain.gain.setTargetAtTime(mix.crowdGain, now, 0.35);
    }

    if (mix.isDay && spatialCtx.greenTiles > 0 && !spatialCtx.isPaused) {
      this.birdTimer += spatialCtx.dt;
      if (this.birdTimer >= mix.birdIntervalSec) {
        this.birdTimer = 0;
        this.triggerBirdChirp(clamp01(spatialCtx.volume), mix.proximityFactor);
      }
    }
  }

  public update(
    enabled: boolean,
    volume: number,
    hourOfDay: number,
    dt: number,
    greenTiles: number,
  ): void {
    this.updateSpatial({
      enabled,
      volume,
      hourOfDay,
      dt,
      greenTiles,
    });
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
      this.windFilter = null;
      this.windGain = null;
      this.humGain = null;
      this.waterFilter = null;
      this.waterGain = null;
      this.crowdFilter = null;
      this.crowdGain = null;
      this.active = false;
    }
  }
}

export const ambientAudioEngine = new ProceduralAmbientAudio();
