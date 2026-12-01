import { StreamChunkQueue } from '@/core/runtime/StreamChunkQueue';
import type { StreamChunk } from '@/core/types';

describe('StreamChunkQueue', () => {
  it('delivers buffered chunks in FIFO order and returns null after close', async () => {
    const queue = new StreamChunkQueue();
    const first: StreamChunk = { type: 'text', content: 'a' };
    const second: StreamChunk = { type: 'text', content: 'b' };

    queue.push(first);
    queue.push(second);
    queue.close();
    queue.push({ type: 'text', content: 'ignored-after-close' });

    await expect(queue.next()).resolves.toEqual(first);
    await expect(queue.next()).resolves.toEqual(second);
    await expect(queue.next()).resolves.toBeNull();
  });

  it('resolves pending waiters immediately when chunks arrive or the queue closes', async () => {
    const queue = new StreamChunkQueue();
    const firstWaiter = queue.next();
    const secondWaiter = queue.next();

    const chunk: StreamChunk = { type: 'text', content: 'live' };
    queue.push(chunk);
    queue.close();

    await expect(firstWaiter).resolves.toEqual(chunk);
    await expect(secondWaiter).resolves.toBeNull();
  });
});
