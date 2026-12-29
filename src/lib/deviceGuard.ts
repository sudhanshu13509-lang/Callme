/**
 * Device thermal-throttle & heavy-load guard for Web/PWA.
 *
 * Browsers do not expose raw CPU temperature directly, so this monitor uses
 * real runtime signals that reliably reflect mobile overheating, thermal
 * throttling, or heavy foreground/background apps competing for resources:
 *  - Event-loop / main-thread drift (detects CPU throttling & heavy apps)
 *  - JS heap memory pressure (Chromium performance.memory when available)
 *  - Battery state (discharging below critical 15% threshold when available)
 *
 * When sustained stress is detected (multiple consecutive checks), transcription
 * pauses safely and keeps completed chunks cached. Once the device stays cool
 * and responsive through the cooldown checks, transcription resumes automatically.
 */

export type ThermalPauseReason = 'cpu_overload' | 'low_memory' | 'low_battery' | null;

export interface DeviceHealthSnapshot {
  isOverloaded: boolean;
  reason: ThermalPauseReason;
  label: string;
  loopLagMs: number;
  memoryRatio: number | null;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
}

interface BatteryLike {
  level: number;
  charging: boolean;
}

interface NavigatorWithBattery extends Navigator {
  getBattery?: () => Promise<BatteryLike>;
}

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize: number;
    jsHeapSizeLimit: number;
  };
}

const LAG_PAUSE_MS = 450; // Sustained >450ms drift avoids false pauses during normal audio decoding
const LAG_COOL_MS = 100; // Calm <100ms drift confirms the device is responsive and cool again
const MEMORY_PAUSE_RATIO = 0.88;
const MEMORY_COOL_RATIO = 0.72;
const LOW_BATTERY_LEVEL = 0.15;
const RESUME_BATTERY_LEVEL = 0.18;

const SAMPLE_INTERVAL_MS = 3000;
const CONSECUTIVE_STRESS_TO_PAUSE = 3; // Avoid false pauses from a brief audio decode spike
const CONSECUTIVE_COOL_TO_RESUME = 3; // Confirm device stayed cool for ~9s+ before resuming
const MIN_COOLDOWN_MS = 18_000; // Give mobile CPU at least 18s to shed heat

let cachedBattery: BatteryLike | null = null;
let batteryFetchStarted = false;

async function ensureBatteryHandle(): Promise<BatteryLike | null> {
  if (cachedBattery) return cachedBattery;
  if (batteryFetchStarted) return null;
  batteryFetchStarted = true;
  try {
    const nav = navigator as NavigatorWithBattery;
    if (typeof nav.getBattery === 'function') {
      cachedBattery = await nav.getBattery();
      return cachedBattery;
    }
  } catch {
    // Unsupported or blocked
  }
  return null;
}

function measureMemoryRatio(): number | null {
  try {
    const mem = (performance as PerformanceWithMemory).memory;
    if (!mem || !mem.jsHeapSizeLimit) return null;
    return mem.usedJSHeapSize / mem.jsHeapSizeLimit;
  } catch {
    return null;
  }
}

function measureLoopLag(): Promise<number> {
  return new Promise((resolve) => {
    const expected = 250;
    const start = performance.now();
    window.setTimeout(() => {
      const drift = Math.max(0, performance.now() - start - expected);
      resolve(Math.round(drift));
    }, expected);
  });
}

export async function sampleDeviceHealth(): Promise<DeviceHealthSnapshot> {
  // Ignore hidden tabs where browsers intentionally throttle timers
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return {
      isOverloaded: false,
      reason: null,
      label: 'Background tab',
      loopLagMs: 0,
      memoryRatio: measureMemoryRatio(),
      batteryLevel: cachedBattery ? cachedBattery.level : null,
      batteryCharging: cachedBattery ? cachedBattery.charging : null,
    };
  }

  const [loopLagMs, battery] = await Promise.all([measureLoopLag(), ensureBatteryHandle()]);
  const memoryRatio = measureMemoryRatio();
  const batteryLevel = battery ? battery.level : null;
  const batteryCharging = battery ? battery.charging : null;

  if (batteryLevel !== null && batteryCharging === false && batteryLevel <= LOW_BATTERY_LEVEL) {
    return {
      isOverloaded: true,
      reason: 'low_battery',
      label: `Low battery (${Math.round(batteryLevel * 100)}%) — paused to prevent heat`,
      loopLagMs,
      memoryRatio,
      batteryLevel,
      batteryCharging,
    };
  }

  if (memoryRatio !== null && memoryRatio >= MEMORY_PAUSE_RATIO) {
    return {
      isOverloaded: true,
      reason: 'low_memory',
      label: 'Heavy apps using memory — paused until free',
      loopLagMs,
      memoryRatio,
      batteryLevel,
      batteryCharging,
    };
  }

  if (loopLagMs >= LAG_PAUSE_MS) {
    return {
      isOverloaded: true,
      reason: 'cpu_overload',
      label: 'Device busy or warming up — cooling down',
      loopLagMs,
      memoryRatio,
      batteryLevel,
      batteryCharging,
    };
  }

  return {
    isOverloaded: false,
    reason: null,
    label: 'Cool & ready',
    loopLagMs,
    memoryRatio,
    batteryLevel,
    batteryCharging,
  };
}

function isClearlyCool(snap: DeviceHealthSnapshot): boolean {
  if (snap.loopLagMs > LAG_COOL_MS) return false;
  if (snap.memoryRatio !== null && snap.memoryRatio > MEMORY_COOL_RATIO) return false;
  if (
    snap.batteryLevel !== null &&
    snap.batteryCharging === false &&
    snap.batteryLevel < RESUME_BATTERY_LEVEL
  ) {
    return false;
  }
  return true;
}

export interface ThermalGuardCallbacks {
  isEnabled: () => boolean;
  isCurrentlyPaused: () => boolean;
  onPauseForHeat: (reason: Exclude<ThermalPauseReason, null>, label: string) => void;
  onResumeWhenCool: () => void;
}

/**
 * Starts a lightweight adaptive monitor that pauses transcription during sustained
 * thermal throttling / heavy app load and resumes automatically when cool again.
 */
export function startDeviceGuard(callbacks: ThermalGuardCallbacks): () => void {
  let stopped = false;
  let stressStreak = 0;
  let coolStreak = 0;
  let pausedAt = 0;
  let sampling = false;

  const tick = async () => {
    if (stopped || sampling) return;
    if (!callbacks.isEnabled()) {
      stressStreak = 0;
      coolStreak = 0;
      return;
    }
    if (document.visibilityState === 'hidden') return;

    sampling = true;
    try {
      const snap = await sampleDeviceHealth();
      if (stopped) return;

      if (!callbacks.isCurrentlyPaused()) {
        if (snap.isOverloaded && snap.reason) {
          stressStreak++;
          coolStreak = 0;
          if (stressStreak >= CONSECUTIVE_STRESS_TO_PAUSE) {
            pausedAt = Date.now();
            stressStreak = 0;
            callbacks.onPauseForHeat(snap.reason, snap.label);
          }
        } else {
          stressStreak = 0;
        }
      } else {
        const cooledLongEnough = Date.now() - pausedAt >= MIN_COOLDOWN_MS;
        if (cooledLongEnough && isClearlyCool(snap)) {
          coolStreak++;
          if (coolStreak >= CONSECUTIVE_COOL_TO_RESUME) {
            coolStreak = 0;
            pausedAt = 0;
            callbacks.onResumeWhenCool();
          }
        } else {
          coolStreak = 0;
        }
      }
    } finally {
      sampling = false;
    }
  };

  const timer = window.setInterval(() => void tick(), SAMPLE_INTERVAL_MS);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}
