import { getRuntimeKey } from 'hono/adapter';
import { openMailbox, type ImapSession } from './imap';

export type { ImapSession };
export const IMAP_HOST = 'imap.qiye.aliyun.com';

type Credentials = { host: string; mailAddress: string; password: string };

async function connectTls() {
  if (getRuntimeKey() === 'workerd') {
    const { connect } = await import('cloudflare:sockets');
    const socket = connect(
      { hostname: IMAP_HOST, port: 993 },
      { secureTransport: 'on', allowHalfOpen: false },
    );
    // opened and the locked streams surface connection failures to the caller.
    void socket.closed.catch(() => {});
    return socket;
  }

  const { connect } = await import('node:tls');
  const { Duplex } = await import('node:stream');
  const { once } = await import('node:events');
  const socket = connect({
    host: IMAP_HOST,
    servername: IMAP_HOST,
    port: 993,
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
  });
  const opened = once(socket, 'secureConnect').then(() => {
    if (!socket.authorized) throw new Error('Untrusted IMAP server');
  });
  return {
    ...Duplex.toWeb(socket),
    opened,
    async close() {
      socket.destroy();
    },
  };
}

function connectionFailure(): never {
  throw new Error('IMAP connection failed');
}

/** One verified TLS connection per batch. The deadline bounds I/O without detaching application work. */
export async function withImap<T>(
  { host, mailAddress, password }: Credentials,
  folder: string,
  run: (session: ImapSession) => Promise<T>,
): Promise<T> {
  if (
    host !== IMAP_HOST ||
    !/^(inbox|sent)$/i.test(folder) ||
    !/^[^\s@]+@[^\s@]+$/.test(mailAddress) ||
    mailAddress.length > 254 ||
    !password ||
    password.length > 1024 ||
    /\p{Cc}/u.test(mailAddress + password)
  )
    throw new Error('Invalid IMAP configuration');

  const socket = await connectTls().catch(connectionFailure);
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= socket.close().catch(() => {}));
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('IMAP timeout'));
      void close();
    }, 20_000);
  });
  const wait = <V>(operation: Promise<V>) =>
    Promise.race([operation.catch(connectionFailure), deadline]);
  try {
    await wait<unknown>(socket.opened);
    const reader = socket.readable.getReader();
    const writer = socket.writable.getWriter();
    const wire = {
      async read(): Promise<Uint8Array> {
        const chunk = await wait(reader.read());
        if (chunk.done || !(chunk.value instanceof Uint8Array)) connectionFailure();
        return chunk.value;
      },
      write(bytes: Uint8Array) {
        return wait(writer.write(bytes));
      },
    };
    try {
      const mailbox = await openMailbox(wire, mailAddress, password, folder.toLowerCase());
      const result = await run(mailbox);
      if (!closing) await wire.write(Buffer.from('END LOGOUT\r\n')).catch(() => {});
      return result;
    } finally {
      reader.releaseLock();
      writer.releaseLock();
    }
  } finally {
    await Promise.race([close(), deadline]).catch(() => {});
    clearTimeout(timer!);
  }
}
