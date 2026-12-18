import { connect } from 'cloudflare:sockets';
import { describe, expect, it, vi } from 'vitest';
import { withImap, IMAP_HOST } from '../transport';

const tls = vi.hoisted(() => vi.fn());
vi.mock('cloudflare:sockets', () => ({ connect: tls }));
const credentials = { host: IMAP_HOST, mailAddress: 'me@example.org', password: 'fake' };

describe('Workers IMAP transport', () => {
  it('opens a single TLS socket, reads an anchor through Web Streams, and closes it', async () => {
    expect(connect).toBe(tls);
    const close = vi.fn(async () => {});
    const writes: string[] = [];
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            '* OK hello\r\nM1 OK authenticated\r\n* OK [UIDVALIDITY 1]\r\n* OK [UIDNEXT 4]\r\nM2 OK done\r\n',
          ),
        );
      },
    });
    const writable = new WritableStream<Uint8Array>({
      write(chunk) {
        writes.push(new TextDecoder().decode(chunk));
      },
    });
    tls.mockReturnValueOnce({
      readable,
      writable,
      opened: Promise.resolve(),
      closed: Promise.resolve(),
      close,
    });
    await expect(withImap(credentials, 'inbox', async (session) => session.uidNext)).resolves.toBe(
      4,
    );
    expect(tls).toHaveBeenCalledExactlyOnceWith(
      { hostname: 'imap.qiye.aliyun.com', port: 993 },
      { secureTransport: 'on', allowHalfOpen: false },
    );
    expect(writes.slice(1)).toEqual(['M2 EXAMINE "INBOX"\r\n', 'END LOGOUT\r\n']);
    expect(close).toHaveBeenCalledOnce();
  });
});
