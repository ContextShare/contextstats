import { describe, expect, it, vi } from 'vitest';
import { readPages } from '../src/extensions/stats/review';

const anchor = {id:'m', ordinal:1, role:'assistant', provider:null, content:'Answer'};
const cursor = 'a'.repeat(64);
const event = {message_id:anchor.id, key:'visible'};
const first = {events:[event], next:cursor};

describe('dashboard statistics reader', () => {
  it('returns only events anchored to the visible transcript and waits from the first page', async () => {
    const wait = {start_ms:10, end_ms:40};
    const read = vi.fn()
      .mockResolvedValueOnce({...first, decision_waits:[{...wait, private:'excluded'}]})
      .mockResolvedValueOnce({events:[{message_id:'unrelated'}], decision_waits:[{start_ms:5,end_ms:6}], next:null});
    const progress = vi.fn();
    const result = await readPages(read, [anchor], progress);
    expect(result).toEqual({events:[event], decisionWaits:[wait]});
    expect(read.mock.calls).toEqual([['stats'], ['stats?after='+cursor]]);
    expect(progress).toHaveBeenCalledWith(1);
  });

  it('discards earlier pages if a later request observes disabled Stats', async () => {
    const read = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce({disabled:true});
    expect(await readPages(read, [anchor], vi.fn())).toBeNull();
  });

  it('stops on repeated cursors instead of returning a partial timeline', async () => {
    const read = vi.fn().mockResolvedValue(first);
    await expect(readPages(read, [anchor], vi.fn())).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
