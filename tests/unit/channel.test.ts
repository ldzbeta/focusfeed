import { describe, expect, it } from 'vitest';
import {
  CHANNEL_STORAGE_KEY,
  channelEvents,
  dispatchBridgeEvent,
  makeChannelName,
  parseBridgeMessage,
  resolveChannelName,
  serializeBridgeMessage,
  type StorageLike,
} from '../../src/shared/channel';

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe('bridge channel naming', () => {
  it('makes a random prefixed channel name', () => {
    const name = makeChannelName(() => 0.5);
    expect(name.startsWith('ff:bridge:')).toBe(true);
    expect(name).toHaveLength('ff:bridge:'.length + 32);
  });

  it('creates the channel once and reuses it from storage', () => {
    const storage = memoryStorage();
    let calls = 0;
    const random = (): number => {
      calls += 1;
      return calls / 10;
    };
    const first = resolveChannelName(storage, random);
    const second = resolveChannelName(storage, random);
    expect(first).toBe(second);
    expect(storage.getItem(CHANNEL_STORAGE_KEY)).toBe(first);
    expect(calls).toBe(4); // generated only once
  });

  it('falls back safely when storage is missing or throws', () => {
    expect(resolveChannelName(null)).toBe('ff:bridge:fallback');
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(resolveChannelName(throwing)).toBe('ff:bridge:fallback');
  });

  it('derives distinct event names for each direction', () => {
    const events = channelEvents('ff:bridge:abc');
    expect(events.toIsolated).toBe('ff:bridge:abc:to-isolated');
    expect(events.toMain).toBe('ff:bridge:abc:to-main');
    expect(events.toIsolated).not.toBe(events.toMain);
  });
});

describe('bridge messages', () => {
  it('round-trips through a JSON string CustomEvent detail', () => {
    const target = new EventTarget();
    const received: unknown[] = [];
    target.addEventListener('ff:test', (event) => {
      received.push((event as CustomEvent<unknown>).detail);
    });

    const message = { kind: 'ff:main-ready', href: 'https://www.instagram.com/' } as const;
    dispatchBridgeEvent(target, 'ff:test', message);

    expect(received).toHaveLength(1);
    expect(typeof received[0]).toBe('string');
    expect(parseBridgeMessage(received[0])).toEqual(message);
  });

  it('rejects non-string or malformed details without throwing', () => {
    expect(parseBridgeMessage({ kind: 'ff:main-ready' })).toBeNull();
    expect(parseBridgeMessage('{bad json')).toBeNull();
    expect(parseBridgeMessage('null')).toBeNull();
    expect(parseBridgeMessage('"text"')).toBeNull();
    expect(serializeBridgeMessage({ kind: 'ff:state', snapshot: {} as never })).toContain('ff:state');
  });
});
