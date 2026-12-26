export type FrameGrant =
  | { ticket: string; source: HTMLCanvasElement }
  | { ticket: string; receive: (image: string, count: number) => void };

const maxBytes = 96 * 1024;

// A frame grant is separate from signaling. Acks are one byte and never
// authorize a new session or extend its lease.
export function connectFrames(grant: FrameGrant, authorized: () => boolean, fail: () => void) {
  const role = 'source' in grant ? 'publish' : 'view';
  const socket = new WebSocket(
    'wss://' + location.host + '/frames/' + role,
    'ticket.' + grant.ticket,
  );
  socket.binaryType = 'arraybuffer';
  let closed = false;
  let busy = false;
  let count = 0;
  let timer = 0;
  const valid = () => !closed && authorized() && socket.readyState === WebSocket.OPEN;
  function send(data: Blob | Uint8Array<ArrayBuffer>) {
    if (!valid() || socket.bufferedAmount) return fail();
    busy = false;
    socket.send(data);
  }

  async function receive(data: ArrayBuffer) {
    if (!valid() || busy || !(data instanceof ArrayBuffer) || data.byteLength > maxBytes)
      return fail();
    busy = true;
    if ('source' in grant) {
      if (data.byteLength !== 1 || new Uint8Array(data)[0] !== 1) return fail();
      timer = window.setTimeout(() => {
        if (!valid()) return fail();
        grant.source.toBlob(
          (blob) => {
            if (!blob || blob.type !== 'image/webp' || blob.size > maxBytes) return fail();
            send(blob);
          },
          'image/webp',
          0.8,
        );
      }, 500);
      return;
    }
    // Live display and the bounded replay strip share one in-memory image.
    const image = new Image();
    image.src = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject());
      reader.readAsDataURL(new Blob([data], { type: 'image/webp' }));
    });
    await image.decode();
    if (!valid() || image.naturalWidth !== 480 || image.naturalHeight !== 854) return fail();
    grant.receive(image.src, ++count);
    send(new Uint8Array([1]));
  }
  socket.onmessage = (event) => void receive(event.data).catch(fail);
  socket.onclose = socket.onerror = fail;
  return () => {
    closed = true;
    clearTimeout(timer);
    socket.close();
  };
}
