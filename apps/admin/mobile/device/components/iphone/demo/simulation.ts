/** Two samples per second. A sample is derived only from its tick, including during replay. */
export const sampleMs = 500;
export const stopTick = 46;
export const endTick = 50;
export const budget = 3000;
export const products = ['jasmine', 'lemon', 'matcha', 'cake'] as const;
export const prices = [1600, 1200, 1800, 2200];
export const frames = [
  { tick: 0, key: 'shop' },
  { tick: 6, key: 'empty' },
  { tick: 14, key: 'pick' },
  { tick: 22, key: 'ice' },
  { tick: 30, key: 'add' },
  { tick: 40, key: 'verify' },
] as const;

export function frameIndex(tick: number) {
  return frames.filter((frame) => frame.tick <= tick).length - 1;
}

export function clock(tick: number) {
  return '00:' + String(Math.floor(tick / 2)).padStart(2, '0');
}

export const money = (fen: number) => '¥' + (fen / 100).toFixed(2);

export function basket(tick: number) {
  const count = tick >= 30 ? 2 : tick >= 22 ? 1 : 0;
  return { count, total: prices.slice(0, count).reduce((sum, price) => sum + price, 0) };
}

export function sample(tick: number) {
  if (tick < 0 || tick >= stopTick) return null;
  const sheet =
    (tick >= 6 && tick < 10) || tick >= 38 ? 'cart' : tick >= 13 && tick < 22 ? 'options' : null;
  const touch =
    (tick >= 3 && tick < 6) || (tick >= 35 && tick < 38)
      ? 'basket'
      : tick >= 10 && tick < 14
        ? 'first'
        : tick >= 15 && tick < 18
          ? 'ice'
          : tick >= 19 && tick < 22
            ? 'confirm'
            : tick >= 26 && tick < 30
              ? 'second'
              : null;
  return {
    ...basket(tick),
    sheet,
    touch,
    lessIce: tick >= 17,
    added: (tick >= 22 && tick <= 24) || (tick >= 30 && tick <= 33),
  };
}
