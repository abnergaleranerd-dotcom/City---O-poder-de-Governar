import { GameTimeConfig, SpeedValue, TimePreset } from '../../types/game';

export const FIXED_SIM_DT = 1 / 20; // 20 Hz deterministic simulation step
export const MAX_FRAME_DT = 0.15; // Clamp large pauses/tab-switches
const MAX_CALENDAR_FRAME_DT = 0.5;

export const TIME_PRESET_SECONDS: Record<TimePreset, number> = {
  relaxed: 300, // 5 min per game day
  balanced: 180, // 3 min per game day (default)
  strategic: 60, // 1 min per game day
};

export function createDefaultTimeConfig(): GameTimeConfig {
  return {
    secondsPerDay: TIME_PRESET_SECONDS.balanced,
    preset: 'balanced',
    npcSpeedMultiplier: 1.0,
    trafficIntensity: 1.0,
    pedestrianDensity: 1.0,
    vegetationDensity: 1.0,
    cameraSpeed: 1.0,
    ambientAudioEnabled: false,
    ambientVolume: 0.45,
    debugOverlay: false,
    creativeInstantBuild: false,
  };
}

export function applyTimePreset(config: GameTimeConfig, preset: TimePreset): GameTimeConfig {
  return {
    ...config,
    preset,
    secondsPerDay: TIME_PRESET_SECONDS[preset],
  };
}

export interface ClockStepResult {
  fixedSteps: number;
  fixedDt: number;
  physicalScale: number;
  calendarHoursDelta: number;
  calendarSimSeconds: number;
  physicalDt: number;
  alpha: number;
}

/**
 * Decouples calendar time (day/month/year) from physical movement speed and frame rate.
 * Even at 8x calendar speed, pedestrians and vehicles move smoothly without cartoonish zooming.
 */
export class SimulationClock {
  private accumulator = 0;
  private pendingCalendarSeconds = 0;

  public reset(): void {
    this.accumulator = 0;
    this.pendingCalendarSeconds = 0;
  }

  public computePhysicalScale(speed: SpeedValue): number {
    if (speed <= 0) return 0;
    if (speed === 0.5) return 0.65;
    // Physical locomotion stays at natural 1.0x human/vehicle pace even at 2x/4x/8x calendar speeds
    return 1.0;
  }

  public step(rawDtSeconds: number, speed: SpeedValue, config: GameTimeConfig, elapsedCalendarSeconds?: number): ClockStepResult {
    if (speed <= 0 || rawDtSeconds <= 0) {
      return {
        fixedSteps: 0,
        fixedDt: FIXED_SIM_DT,
        physicalScale: 0,
        calendarHoursDelta: 0,
        calendarSimSeconds: 0,
        physicalDt: 0,
        alpha: 0,
      };
    }

    const clampedDt = Math.min(MAX_FRAME_DT, Math.max(0, rawDtSeconds));
    this.accumulator = Math.min(this.accumulator + clampedDt, FIXED_SIM_DT * 6);
    if (elapsedCalendarSeconds !== undefined && Number.isFinite(elapsedCalendarSeconds)) {
      this.pendingCalendarSeconds += Math.min(MAX_CALENDAR_FRAME_DT, Math.max(0, elapsedCalendarSeconds)) * speed;
    }

    let fixedSteps = 0;
    while (this.accumulator >= FIXED_SIM_DT) {
      this.accumulator -= FIXED_SIM_DT;
      fixedSteps += 1;
    }

    const totalSimDt = fixedSteps * FIXED_SIM_DT;
    const safeSecondsPerDay = Math.min(300, Math.max(60, config.secondsPerDay || 180));
    const calendarSimSeconds = elapsedCalendarSeconds === undefined
      ? totalSimDt * speed
      : fixedSteps > 0 ? this.pendingCalendarSeconds : 0;
    if (fixedSteps > 0) this.pendingCalendarSeconds = 0;
    const calendarHoursDelta = (calendarSimSeconds / safeSecondsPerDay) * 24;
    const physicalScale = this.computePhysicalScale(speed);
    const physicalDt = totalSimDt * physicalScale;
    const alpha = this.accumulator / FIXED_SIM_DT;

    return {
      fixedSteps,
      fixedDt: FIXED_SIM_DT,
      physicalScale,
      calendarHoursDelta,
      calendarSimSeconds,
      physicalDt,
      alpha,
    };
  }
}

export function computeStepTimings(
  dtSeconds: number,
  speed: SpeedValue,
  config: GameTimeConfig,
): { calendarHoursDelta: number; physicalDt: number; calendarSimSeconds: number } {
  if (speed <= 0 || dtSeconds <= 0) {
    return { calendarHoursDelta: 0, physicalDt: 0, calendarSimSeconds: 0 };
  }
  const clamped = Math.min(MAX_FRAME_DT, Math.max(0, dtSeconds));
  const safeSecondsPerDay = Math.min(300, Math.max(60, config.secondsPerDay || 180));
  const calendarSimSeconds = clamped * speed;
  const calendarHoursDelta = (calendarSimSeconds / safeSecondsPerDay) * 24;
  const physScale = speed === 0.5 ? 0.65 : 1.0;
  return {
    calendarHoursDelta,
    physicalDt: clamped * physScale,
    calendarSimSeconds,
  };
}
