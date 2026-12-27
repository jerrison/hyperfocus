export const BROWN_NOISE_LEAK_HZ = 30;
export const BROWN_NOISE_DRIVE = 0.023;
export const BROWN_NOISE_LIMIT_KNEE = 0.7;
export const BROWN_NOISE_WIDTH = 0.7;
export const BROWN_NOISE_LOWPASS_HZ = 1000;
export const BROWN_NOISE_HIGHPASS_HZ = 20;
export const BROWN_NOISE_GAIN_RAMP_SECONDS = 2;

export function softLimit(sample: number): number {
  const magnitude = Math.abs(sample);
  if (magnitude <= BROWN_NOISE_LIMIT_KNEE) return sample;
  const limited =
    BROWN_NOISE_LIMIT_KNEE +
    (1 - BROWN_NOISE_LIMIT_KNEE) *
      Math.tanh((magnitude - BROWN_NOISE_LIMIT_KNEE) / (1 - BROWN_NOISE_LIMIT_KNEE));
  return sample < 0 ? -limited : limited;
}

export interface BrownNoiseData {
  left: Float32Array;
  right: Float32Array;
}

export function generateBrownNoiseData(options: {
  sampleRate: number;
  seconds: number;
  width?: number;
  random?: () => number;
}): BrownNoiseData {
  const sampleRate = options.sampleRate;
  const length = Math.max(1, Math.round(sampleRate * options.seconds));
  const width = options.width ?? BROWN_NOISE_WIDTH;
  const random = options.random ?? Math.random;
  const shared = Math.sqrt(1 - width * width);
  const pole = Math.exp((-2 * Math.PI * BROWN_NOISE_LEAK_HZ) / sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  let leftState = 0;
  let rightState = 0;
  for (let index = 0; index < length; index += 1) {
    leftState = pole * leftState + BROWN_NOISE_DRIVE * (random() * 2 - 1);
    rightState = pole * rightState + BROWN_NOISE_DRIVE * (random() * 2 - 1);
    left[index] = softLimit(leftState);
    right[index] = softLimit(shared * leftState + width * rightState);
  }
  return { left, right };
}
