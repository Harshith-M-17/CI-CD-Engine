import { EventsPublisher } from './events.publisher';

describe('EventsPublisher.logStream', () => {
  let publisher: EventsPublisher;
  const publish = jest.fn().mockResolvedValue(1);

  beforeEach(() => {
    jest.useFakeTimers();
    publish.mockClear();
    publisher = new EventsPublisher({ get: () => undefined } as never);
    (publisher as unknown as { redis: unknown }).redis = { publish };
  });
  afterEach(() => jest.useRealTimers());

  const messages = () => publish.mock.calls.map(([, json]) => JSON.parse(json));

  it('batches many small writes into one message per 250 ms', async () => {
    const stream = publisher.logStream({ id: 'b1', owner: 'u1' } as never);
    for (let i = 0; i < 100; i++) stream.write(`line ${i}\n`);
    expect(publish).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(250);

    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toMatchObject({ type: 'log', buildId: 'b1', ownerId: 'u1' });
    expect(messages()[0].chunk.split('\n')).toHaveLength(101);
  });

  it('flush() publishes immediately (before a status change is saved)', async () => {
    const stream = publisher.logStream({ id: 'b1', owner: 'u1' } as never);
    stream.write('almost done\n');
    await stream.flush();
    expect(messages()).toEqual([
      { type: 'log', buildId: 'b1', ownerId: 'u1', chunk: 'almost done\n' },
    ]);
  });

  it('splits very large output into bounded messages', async () => {
    const stream = publisher.logStream({ id: 'b1', owner: 'u1' } as never);
    stream.write('x'.repeat(150 * 1024));
    await stream.flush();
    expect(messages().map((m) => m.chunk.length)).toEqual([65536, 65536, 22528]);
  });
});
