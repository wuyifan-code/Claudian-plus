import { mapWithConcurrency, yieldToMainThread } from '@/utils/concurrency';

describe('concurrency utilities', () => {
  it('yieldToMainThread resolves asynchronously on the next macrotask', async () => {
    let resolved = false;
    const promise = yieldToMainThread().then(() => {
      resolved = true;
    });
    expect(resolved).toBe(false);
    await promise;
    expect(resolved).toBe(true);
  });

  it('mapWithConcurrency preserves order while bounding in-flight work', async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapWithConcurrency(
      [1, 2, 3, 4, 5],
      async (value) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await yieldToMainThread();
        inFlight -= 1;
        return value * 10;
      },
      2,
    );
    expect(results).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBeLessThanOrEqual(2);
  });
});
