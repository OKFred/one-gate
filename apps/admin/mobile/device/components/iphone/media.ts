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
export type TimelineEvent = {
  type: 'step' | 'frame' | 'exception' | 'missed';
  seq: number;
  elapsedMs: number;
  step: string;
};
export type PeerEvents = {
  phase: (phase: MediaPhase) => void;
  stats: (stats: VideoStats) => void;
  presented?: (seconds: number) => void;
  taskUrl?: string;
  taskId?: string;
  timeline?: (event: TimelineEvent, image?: string) => void;
  mode?: (mode: 'live' | 'frames') => void;
};

function acceptEvent(event: TimelineEvent | undefined, type: string, image: unknown, seq: number) {
  return (
    event &&
    event.type === type &&
    Number.isSafeInteger(event.seq) &&
    event.seq > seq &&
    event.seq <= 1_000_000 &&
    Number.isSafeInteger(event.elapsedMs) &&
    event.elapsedMs >= 0 &&
    event.elapsedMs <= 3600_000 &&
    typeof event.step === 'string' &&
    /^[a-zA-Z0-9._-]{1,64}$/.test(event.step) &&
    (type === 'step'
      ? image === undefined
      : typeof image === 'string' &&
        image.length < 350000 &&
        /^data:image\/(?:jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(image))
  );
}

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
  const task = events.taskUrl !== undefined || events.taskId !== undefined;
  const base = 'wss://' + location.host;
  if (
    task &&
    (!viewer ||
      frames ||
      document.hidden ||
      !/^[\w-]{43}$/.test(ticket) ||
      !events.taskId ||
      !/^[\w-]{8,100}$/.test(events.taskId) ||
      events.taskUrl !== base + '/api/v1/mobile-media/view/' + events.taskId)
  )
    throw Error('MEDIA_GRANT_INVALID');
  // Cold codec enumeration can block the main thread. Do this before consuming the
  // grant, so a slow decoder cannot start device capture while we cannot renew it.
  const codecs =
    viewer && typeof RTCRtpReceiver !== 'undefined'
      ? (RTCRtpReceiver.getCapabilities?.('video')?.codecs ?? [])
      : [];
  if (task && document.hidden) throw Error('MEDIA_HIDDEN');
  const socket = new WebSocket(events.taskUrl ?? base + '/' + role, 'ticket.' + ticket);
  let peer: RTCPeerConnection | undefined;
  let expiry = performance.now() + 5000;
  let closed = false;
  let querying = false;
  let videoCallback = 0;
  let lastVideo = 0;
  let lastWebP = 0;
  let fallback = false;
  let lastSeq = 0;
  const switchToFrames = () => {
    if (closed || fallback) return;
    fallback = true;
    events.mode?.('frames');
    events.phase('fallback');
  };
  const videoUnavailable = () => (task ? switchToFrames() : stop('lost'));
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
    if (task && lastVideo && performance.now() - lastVideo >= 1600) switchToFrames();
    if (!task && fallback && performance.now() - lastWebP >= 1800) return stop('lost');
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
      target.cancelVideoFrameCallback?.(videoCallback);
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
      event?: TimelineEvent;
      image?: string;
    };
    if (closed) return;
    if (performance.now() >= expiry) return stop('lost');
    if (msg.type === 'ended') return stop('ended');
    if (msg.type === 'lease' && (peer || task)) {
      expiry = performance.now() + 5000;
      clearTimeout(leaseTimer);
      leaseTimer = window.setTimeout(() => stop('lost'), 5000);
      return;
    }
    if (task && msg.type === 'frames') return switchToFrames();
    if (task && (msg.type === 'step' || msg.type === 'frame')) {
      if (!authorized() || !msg.event || !acceptEvent(msg.event, msg.type, msg.image, lastSeq))
        return stop('lost');
      lastSeq = msg.event.seq;
      if (msg.type === 'frame' && (!lastVideo || performance.now() - lastVideo >= 1600))
        switchToFrames();
      events.timeline?.(msg.event, msg.image);
      return;
    }
    if (msg.type === 'ready' && !peer && Array.isArray(msg.iceServers)) {
      if (
        task &&
        (typeof RTCPeerConnection === 'undefined' || !viewer || !target.requestVideoFrameCallback)
      )
        return switchToFrames();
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
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')
          videoUnavailable();
      };
      pc.ondatachannel = () => stop('lost');
      pc.ontrack = (e) => {
        if (!viewer || e.track.kind !== 'video' || target.srcObject) return stop('lost');
        target.srcObject = new MediaStream([e.track]);
        e.track.onended = videoUnavailable;
        const presented: VideoFrameRequestCallback = (_, metadata) => {
          if (!authorized()) return stop('lost');
          const now = performance.now();
          // Require two adjacent presentations to recover. An isolated refresh
          // of a frozen track must not bounce the viewer between transports.
          if (!lastVideo || (fallback && now - lastVideo < 450)) {
            fallback = false;
            events.mode?.('live');
            events.phase('live');
          }
          lastVideo = now;
          events.presented?.(metadata.mediaTime);
          if (!closed && (task || frames || events.presented))
            videoCallback = target.requestVideoFrameCallback(presented);
        };
        videoCallback = target.requestVideoFrameCallback(presented);
        void target.play().catch(videoUnavailable);
      };
      if (viewer) {
        const rx = pc.addTransceiver('video', { direction: 'recvonly' });
        rx.setCodecPreferences?.([
          ...codecs.filter((c) => c.mimeType === 'video/H264'),
          ...codecs.filter((c) => c.mimeType === 'video/VP8'),
        ]);
        await pc.setLocalDescription(await pc.createOffer());
        const offer = await localDescription(pc);
        if (authorized()) socket.send(JSON.stringify(offer));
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

  socket.onmessage = (event) =>
    void negotiate(event.data).catch((error: unknown) => {
      if (task && !(error instanceof SyntaxError) && authorized()) switchToFrames();
      else stop('lost');
    });
  socket.onclose = (event) => stop(task && event.code === 1000 ? 'ended' : 'lost');
  socket.onerror = () => stop('lost');
  return leave;
}
