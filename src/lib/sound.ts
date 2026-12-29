let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return null;
    try {
      audioCtx = new AudioContextCtor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function playTone(
  frequency: number,
  durationSec: number,
  type: OscillatorType,
  gainPeak: number,
  delaySec = 0,
) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime + delaySec;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();

  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  oscillator.connect(gain);
  gain.connect(ctx.destination);

  oscillator.start(now);
  oscillator.stop(now + durationSec + 0.02);
}

export function playMoveSound() {
  playTone(220, 0.075, 'triangle', 0.06);
}

export function playCaptureSound() {
  playTone(155, 0.1, 'triangle', 0.09);
  playTone(310, 0.06, 'sine', 0.04, 0.02);
}

export function playCorrectSound() {
  playTone(523.25, 0.13, 'sine', 0.05);
  playTone(659.25, 0.18, 'sine', 0.05, 0.075);
}

export function playIncorrectSound() {
  playTone(195, 0.14, 'sawtooth', 0.035);
  playTone(150, 0.18, 'sawtooth', 0.03, 0.08);
}

export function playCompleteSound() {
  playTone(523.25, 0.18, 'sine', 0.05);
  playTone(659.25, 0.18, 'sine', 0.05, 0.09);
  playTone(783.99, 0.28, 'sine', 0.06, 0.18);
}
