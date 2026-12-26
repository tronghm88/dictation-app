import { costUsd, priceOf } from '../../src/ai-usage/price';

// Spec 013 research R5: the cost of one call, from the price of its model.
const prices = { 'model-a': { in: 1.25, out: 10 }, 'model-a-2026': { in: 2, out: 20 } };

describe('price of a call (spec 013)', () => {
  it('takes the price of the configured model first, then of the model the provider reports', () => {
    expect(priceOf(prices, 'model-a', 'model-a-2026')).toEqual({ in: 1.25, out: 10 });
    expect(priceOf(prices, 'alias', 'model-a-2026')).toEqual({ in: 2, out: 20 });
    expect(priceOf(prices, 'alias', 'unknown')).toBeNull();
    expect(priceOf(prices, 'alias', null)).toBeNull();
  });

  it('works out US dollars from tokens and prices per million, to 6 decimals', () => {
    expect(costUsd({ in: 1.25, out: 10 }, 3000, 1500)).toBe(0.01875);
    expect(costUsd({ in: 0.1, out: 0.5 }, 1, 1)).toBe(0.000001);
    expect(costUsd({ in: 1, out: 1 }, 0, 0)).toBe(0);
  });

  it('knows no cost without a price or without both token counts', () => {
    expect(costUsd(null, 10, 10)).toBeNull();
    expect(costUsd({ in: 1, out: 1 }, undefined, 10)).toBeNull();
    expect(costUsd({ in: 1, out: 1 }, 10, null)).toBeNull();
  });
});
