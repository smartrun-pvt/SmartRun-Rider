/**
 * Triggers a clean dual-tone Web Audio notification chime and device vibration
 * for incoming SmartRUN delivery alerts, honoring Partner Settings safely.
 */
export function triggerOrderAlertFeedback(options: {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
}): { soundPlayed: boolean; vibrated: boolean } {
  let soundPlayed = false;
  let vibrated = false;

  if (options.vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      vibrated = navigator.vibrate([180, 90, 220, 90, 180]);
    } catch {
      vibrated = false;
    }
  }

  if (options.soundEnabled && typeof window !== 'undefined') {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        const playTone = (freq: number, startOffset: number, duration: number) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + startOffset);
          gain.gain.setValueAtTime(0.001, now + startOffset);
          gain.gain.exponentialRampToValueAtTime(0.14, now + startOffset + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + startOffset);
          osc.stop(now + startOffset + duration);
        };

        playTone(880, 0, 0.16);
        playTone(1174.66, 0.18, 0.22);

        window.setTimeout(() => {
          void ctx.close().catch(() => {});
        }, 600);

        soundPlayed = true;
      }
    } catch {
      soundPlayed = false;
    }
  }

  return { soundPlayed, vibrated };
}
