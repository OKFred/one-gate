import { createHmac, randomBytes } from 'node:crypto';
import { getEnv } from '@hodor/core/utils/env.js';

export function mediaTicket() {
  return randomBytes(32).toString('base64url');
}

export function mediaPolicy() {
  const url = getEnv('ONE_GATE_MEDIA_TURN_URL');
  const secret = getEnv('ONE_GATE_MEDIA_TURN_SECRET');
  if (!url && !secret && getEnv('ONE_GATE_MEDIA_LAN') === '1')
    return { type: 'ready', relay: false, iceServers: [] };
  if (
    !url ||
    !/^turns:[a-zA-Z0-9.-]+:[0-9]{1,5}\?transport=tcp$/.test(url) ||
    !secret ||
    secret.length < 32
  )
    return null;
  const username = String(Math.floor(Date.now() / 1000) + 180) + ':' + mediaTicket();
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { type: 'ready', relay: true, iceServers: [{ urls: [url], username, credential }] };
}

/** One video m-line only. Neither peer is allowed to add tracks or a data channel. */
export function parseSignal(raw: string, viewer: boolean, relay: boolean) {
  if (raw.length > 65536) throw Error('MEDIA_SIGNAL');
  const { type, sdp } = JSON.parse(raw) as { type: unknown; sdp: unknown };
  if (!viewer && type === 'ended' && sdp === undefined) return { type: 'ended' };
  if (
    type !== (viewer ? 'offer' : 'answer') ||
    typeof sdp !== 'string' ||
    !sdp.startsWith('v=0\r\n') ||
    sdp.includes('\0')
  )
    throw Error('MEDIA_SIGNAL');
  const lines = sdp.split(/\r?\n/);
  const media = lines.filter((l) => l.startsWith('m='));
  const direction = lines.filter((l) => /^a=(sendrecv|sendonly|recvonly|inactive)$/.test(l));
  if (
    media.length !== 1 ||
    !/^m=video \d+ UDP\/TLS\/RTP\/SAVPF /.test(media[0]) ||
    direction.length !== 1 ||
    direction[0] !== (viewer ? 'a=recvonly' : 'a=sendonly') ||
    lines.some((l) => l.startsWith('a=candidate:') && relay && !l.includes(' typ relay'))
  )
    throw Error('MEDIA_SIGNAL');
  return { type: viewer ? 'offer' : 'answer', sdp };
}
