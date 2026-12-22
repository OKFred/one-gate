import { connectFrames, type FrameGrant } from './frames';

/** Read-only video endpoint. A new connection never dispatches a business task. */
export type MediaPhase = 'connecting' | 'live' | 'fallback' | 'ended' | 'lost';
export type VideoStats = {
  frames: number;
  lost: number;
  fps: number;
  route: string;
  codec: string;
};
export type PeerEvents = {
  phase: (phase: MediaPhase) => void;
  stats: (stats: VideoStats) => void;
  presented?: (seconds: number) => void;
};

function localDescription(peer: RTCPeerConnection): Promise<RTCSessionDescription> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('ICE timeout')), 9000);
    const check = () => {
      if (peer.iceGatheringState !== 'complete' || !peer.localDescription) return;
      window.clearTimeout(timer);
      peer.removeEventListener('icegatheringstatechange', check);
      resolve(peer.localDescription);
    };
    peer.addEventListener('icegatheringstatechange', check);
    check();
  });
}

async function statistics(peer: RTCPeerConnection): Promise<VideoStats> {
  const report = await peer.getStats();
  const sample = { frames: 0, lost: 0, fps: 0, route: '', codec: '' };
  report.forEach((entry) => {
    if (entry.type === 'inbound-rtp' && entry.kind === 'video') {
      sample.frames = entry.framesDecoded ?? 0;
      sample.lost = entry.packetsLost ?? 0;
      sample.fps = entry.framesPerSecond ?? 0;
      sample.codec = report.get(entry.codecId)?.mimeType?.split('/')[1] ?? '';
    }
    if (entry.type === 'transport') {
      const pair = report.get(entry.selectedCandidatePairId);
      sample.route = report.get(pair?.localCandidateId)?.candidateType ?? '';
    }
  });
  return sample;
}

export function connectMedia(
  ticket: string,
  target: HTMLVideoElement | MediaStreamTrack,
  events: PeerEvents,
  frames?: FrameGrant,
) {
  const viewer = target instanceof HTMLVideoElement;
  const role = viewer ? 'view' : 'publish';
  const socket = new WebSocket('wss://' + location.host + '/' + role, 'ticket.' + ticket);
  let peer: RTCPeerConnection | undefined;
  let expiry = performance.now() + 5000;
  let closed = false;
  let querying = false;
  let videoCallback = 0;
  let lastVideo = 0;
  let lastWebP = 0;
  let fallback = false;
  let closeFrames: (() => void) | undefined;
  let receivedDescription = false;
  let leaseTimer = window.setTimeout(() => stop('lost'), 5000);
  const authorized = () =>
    !closed &&
    !document.hidden &&
    socket.readyState === WebSocket.OPEN &&
    performance.now() < expiry;

  const watchdog = window.setInterval(async () => {
    if (performance.now() >= expiry) return stop('lost');
    if (fallback && performance.now() - lastWebP >= 1800) return stop('lost');
    if (!viewer || !peer || querying || peer.connectionState !== 'connected') return;
    querying = true;
    try {
      const sample = await statistics(peer);
      if (!authorized()) return stop('lost');
      events.stats(sample);
    } catch {
      stop('lost');
    } finally {
      querying = false;
    }
  }, 500);

  function stop(phase: MediaPhase) {
    if (closed) return;
    closed = true;
    clearInterval(watchdog);
    clearTimeout(leaseTimer);
    closeFrames?.();
    if (viewer) {
      target.cancelVideoFrameCallback(videoCallback);
      target.srcObject = null;
    } else {
      target.stop();
    }
    peer?.close();
    socket.close();
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', leave);
    events.phase(phase);
  }

  const visibility = () => {
    if (document.hidden) stop('lost');
  };
  const leave = () => stop('ended');
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', leave);

  async function negotiate(message: string) {
    const msg = JSON.parse(message) as {
      type: string;
      sdp?: string;
      relay?: boolean;
      iceServers?: RTCIceServer[];
    };
    if (closed) return;
    if (performance.now() >= expiry) return stop('lost');
    if (msg.type === 'ended') return stop('ended');
    if (msg.type === 'lease' && peer) {
      expiry = performance.now() + 5000;
      clearTimeout(leaseTimer);
      leaseTimer = window.setTimeout(() => stop('lost'), 5000);
      return;
    }
    if (msg.type === 'ready' && !peer && Array.isArray(msg.iceServers)) {
      const pc = new RTCPeerConnection({
        iceServers: msg.iceServers,
        iceTransportPolicy: msg.relay ? 'relay' : 'all',
      });
      peer = pc;
      if (frames) {
        const receiving = 'receive' in frames;
        if (viewer !== receiving) return stop('lost');
        closeFrames = connectFrames(
          'source' in frames
            ? frames
            : {
                ticket: frames.ticket,
                receive(image, count) {
                  lastWebP = performance.now();
                  if (!lastVideo || (lastWebP - lastVideo < 1600 && !fallback)) return;
                  if (!fallback) {
                    fallback = true;
                    events.phase('fallback');
                  }
                  frames.receive(image, count);
                },
              },
          authorized,
          () => stop('lost'),
        );
      }
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') stop('lost');
      };
      pc.ondatachannel = () => stop('lost');
      pc.ontrack = (e) => {
        if (!viewer || e.track.kind !== 'video' || target.srcObject) return stop('lost');
        target.srcObject = new MediaStream([e.track]);
        e.track.onended = () => stop('lost');
        const presented: VideoFrameRequestCallback = (_, metadata) => {
          if (!authorized()) return stop('lost');
          const now = performance.now();
          // Require two adjacent presentations to recover. An isolated refresh
          // of a frozen track must not bounce the viewer between transports.
          if (!lastVideo || (fallback && now - lastVideo < 450)) {
            fallback = false;
            events.phase('live');
          }
          lastVideo = now;
          events.presented?.(metadata.mediaTime);
          if (!closed && (frames || events.presented))
            videoCallback = target.requestVideoFrameCallback(presented);
        };
        videoCallback = target.requestVideoFrameCallback(presented);
        void target.play().catch(() => stop('lost'));
      };
      if (viewer) {
        const rx = pc.addTransceiver('video', { direction: 'recvonly' });
        const codecs = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
        rx.setCodecPreferences([
          ...codecs.filter((c) => c.mimeType === 'video/H264'),
          ...codecs.filter((c) => c.mimeType === 'video/VP8'),
        ]);
        await pc.setLocalDescription(await pc.createOffer());
        const offer = await localDescription(pc);
        if (!closed) socket.send(JSON.stringify(offer));
      }
      return;
    }
    if (!peer || receivedDescription || !msg.sdp || msg.type !== (viewer ? 'answer' : 'offer'))
      return stop('lost');
    receivedDescription = true;
    await peer.setRemoteDescription({ type: viewer ? 'answer' : 'offer', sdp: msg.sdp });
    if (!viewer && !closed) {
      const tx = peer.getTransceivers()[0];
      tx.direction = 'sendonly';
      await tx.sender.replaceTrack(target);
      await peer.setLocalDescription(await peer.createAnswer());
      const answer = await localDescription(peer);
      if (!closed) socket.send(JSON.stringify(answer));
    }
  }

  socket.onmessage = (event) => void negotiate(event.data).catch(() => stop('lost'));
  socket.onclose = socket.onerror = () => stop('lost');
  return leave;
}
