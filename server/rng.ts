import { randomInt, randomUUID } from "node:crypto";

// S-08: every outcome that involves money uses the OS CSPRNG instead of Math.random().

const RANGE = 2 ** 48;

/** Uniform float in [0, 1). Drop-in replacement for Math.random(). */
export function secureRandom(): number {
  return randomInt(0, RANGE) / RANGE;
}

/** Uniform integer in [min, max). */
export function secureInt(min: number, max: number): number {
  return randomInt(min, max);
}

/** Random element of a non-empty array. */
export function securePick<T>(items: readonly T[]): T {
  return items[randomInt(0, items.length)];
}

/** Fisher–Yates shuffle (returns a new array). */
export function secureShuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function secureId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}
