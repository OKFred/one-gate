import { Duplex } from 'node:stream';
import { connect } from 'node:tls';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAP_HOST, withImap } from '../transport';

const tls = vi.hoisted(() => vi.fn());
vi.mock('node:tls', () => ({ connect: tls }));
const credentials = { host: IMAP_HOST, mailAddress: 'me@example.org', password: 'fake' };

function fakeSocket(authorized: boolean, replies: string[]) {
  const writes: string[] = [];
  const socket = Object.assign(
    new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        writes.push(chunk.toString());
        const reply = replies.shift();
        if (reply) this.push(reply);
        callback();
      },
    }),
    { authorized },
  );
  tls.mockImplementationOnce(() => {
    queueMicrotask(() => {
      socket.emit('secureConnect');
      socket.push('* OK ready\r\n');
    });
    return socket;
  });
  return { socket, writes };
}

describe('Node IMAP transport', () => {
  beforeEach(() => {
    expect(connect).toBe(tls);
    tls.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('uses mandatory TLS with SNI, reads no message on verify and closes the connection', async () => {
    const { socket, writes } = fakeSocket(true, [
      'M1 OK done\r\n',
      '* OK [UIDVALIDITY 41]\r\n* OK [UIDNEXT 2]\r\nM2 OK done\r\n',
    ]);
    await expect(withImap(credentials, 'inbox', async (s) => s.uidNext)).resolves.toBe(2);
    expect(tls).toHaveBeenCalledExactlyOnceWith({
      host: 'imap.qiye.aliyun.com',
      servername: 'imap.qiye.aliyun.com',
      port: 993,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    });
    expect(writes.slice(1)).toEqual(['M2 EXAMINE "INBOX"\r\n', 'END LOGOUT\r\n']);
    expect(socket.destroyed).toBe(true);
  });

  it('refuses untrusted hosts, commands and control characters before opening sockets', async () => {
    for (const account of [
      { ...credentials, host: IMAP_HOST + '.invalid' },
      { ...credentials, password: 'x\r\nNOOP' },
    ]) {
      await expect(withImap(account, 'inbox', vi.fn())).rejects.toThrow(
        'Invalid IMAP configuration',
      );
    }
    await expect(withImap(credentials, 'Drafts', vi.fn())).rejects.toThrow(
      'Invalid IMAP configuration',
    );
    expect(tls).not.toHaveBeenCalled();
  });

  it('never sends credentials on an unauthorized connection', async () => {
    const { socket, writes } = fakeSocket(false, []);
    await expect(withImap(credentials, 'inbox', vi.fn())).rejects.toThrow('IMAP connection failed');
    expect(writes).toEqual([]);
    expect(socket.destroyed).toBe(true);
  });

  it('redacts upstream failures and does not retry', async () => {
    const { socket, writes } = fakeSocket(true, ['M1 NO private upstream details\r\n']);
    await expect(withImap(credentials, 'inbox', vi.fn())).rejects.toThrow(
      /^Invalid IMAP exchange$/,
    );
    expect(tls).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(1);
    expect(socket.destroyed).toBe(true);
  });

  it('aborts stalled reads on the connection deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { socket } = fakeSocket(true, []);
    const pending = expect(withImap(credentials, 'inbox', vi.fn())).rejects.toThrow('IMAP timeout');
    await vi.waitFor(() => expect(tls).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(20_001);
    await pending;
    expect(socket.destroyed).toBe(true);
  });
});
