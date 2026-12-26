import { useLayoutEffect, useRef, useState } from 'react';
import { replayFn, watchFn, type TaskMediaEvent } from '@/api/admin/mobile/async-task';
import {
  isCurrentAuthSession,
  subscribeAuthChanges,
  TOTP_GATE_REQUIRED_EVENT,
  type AuthSessionSnapshot,
} from '@/utils/auth';
import { connectMedia, type MediaPhase, type VideoStats } from './iphone/media';

export type Session = { mode: 'watch' | 'replay'; auth: AuthSessionSnapshot };
export type Reason = 'closed' | 'ended' | 'lost' | 'expired' | 'unavailable';
type Seek = { select: (seq: number) => void; resume: () => void };
const local = { ignoreAbort: true, errorPresentation: 'local', timeout: 6500 } as const;
const imagePattern = /^data:image\/(?:webp|jpeg);base64,[a-zA-Z0-9+/]+={0,2}$/;
const validImage = (src: unknown): src is string =>
  typeof src === 'string' &&
  src.length <= 349_560 &&
  imagePattern.test(src) &&
  (src.length - src.indexOf(',') - 1) % 4 === 0;
export const hasImage = (event: TaskMediaEvent) =>
  event.type === 'frame' || event.type === 'exception';
function validEvent(event: TaskMediaEvent) {
  return (
    event &&
    Number.isSafeInteger(event.seq) &&
    event.seq > 0 &&
    event.seq <= 1_000_000 &&
    Number.isSafeInteger(event.elapsedMs) &&
    event.elapsedMs >= 0 &&
    event.elapsedMs <= 3600_000 &&
    typeof event.step === 'string' &&
    /^[a-zA-Z0-9._-]{1,64}$/.test(event.step) &&
    ['frame', 'step', 'exception', 'missed'].includes(event.type)
  );
}

/** A session belongs to one click, one task and one account. Only the current images are retained. */
export function useTaskMedia(taskId: string, session: Session, stop: (reason: Reason) => void) {
  // MUI mounts both nodes after the dialog portal is attached.
  const [target, video] = useState<HTMLVideoElement | null>(null);
  const [picture, image] = useState<HTMLImageElement | null>(null);
  const controls = useRef<Seek | null>(null);
  const [phase, setPhase] = useState<MediaPhase>('connecting');
  const [events, setEvents] = useState<TaskMediaEvent[]>([]);
  const [latest, setLatest] = useState<string>();
  const [selected, setSelected] = useState<number>();
  const [still, setStill] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [fps, setFps] = useState<number>();
  const watching = session.mode === 'watch';
  useLayoutEffect(() => {
    if (!target || !picture) return;
    const life = new AbortController();
    let read: AbortController | undefined;
    let disconnect: (() => void) | undefined;
    let cursor: number | undefined;
    let deadline = 0;
    let renewal = 0;
    let expires = 0;
    let lastSeq = 0;
    const valid = () =>
      !life.signal.aborted && !document.hidden && isCurrentAuthSession(session.auth);
    const cancelRead = () => {
      read?.abort();
      read = undefined;
      clearTimeout(renewal);
      clearTimeout(deadline);
      clearTimeout(expires);
    };
    const dispose = () => {
      if (life.signal.aborted) return;
      life.abort();
      cancelRead();
      controls.current = null;
      picture.removeAttribute('src');
      target.srcObject = null;
      disconnect?.();
    };
    const close = (reason: Reason) => {
      if (life.signal.aborted) return;
      dispose();
      stop(reason);
    };
    const leave = () => close('closed');
    const visibility = () => {
      if (document.hidden) leave();
    };
    const unsubscribe = subscribeAuthChanges(() => {
      if (!valid()) leave();
    });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', leave);
    window.addEventListener(TOTP_GATE_REQUIRED_EVENT, leave);

    // A historical frame is disclosed only after a fresh, sequence-specific permission check.
    // A short lease also clears it if authority or storage changes while it is on screen.
    async function readTimeline(seq?: number, renew = false) {
      if (!valid()) return;
      read?.abort();
      clearTimeout(renewal);
      const request = new AbortController();
      read = request;
      try {
        const response = await replayFn({
          ...local,
          signal: request.signal,
          data: { taskId, ...(seq !== undefined ? { seq } : {}) },
        });
        if (!valid() || request.signal.aborted) return;
        const data = response.data.data;
        if (
          !response.data.ok ||
          !data ||
          !Array.isArray(data.events) ||
          data.events.length > 2000 ||
          !data.events.every(validEvent)
        )
          throw Error();
        if (
          data.expired ||
          (data.expiresAt !== null &&
            (!Number.isSafeInteger(data.expiresAt) || data.expiresAt <= Date.now()))
        )
          return close('expired');
        const list = data.events;
        if (list.some((event, index) => index > 0 && list[index - 1].seq >= event.seq))
          throw Error();
        if (cursor !== undefined && !list.some((event) => event.seq === cursor && hasImage(event)))
          throw Error();
        if (!watching) setEvents(list);
        setExpiresAt(data.expiresAt);
        clearTimeout(expires);
        if (data.expiresAt !== null) {
          const until = data.expiresAt;
          const check = () => {
            const remaining = until - Date.now();
            if (remaining <= 0) close('expired');
            else expires = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
          };
          check();
        }
        if (seq !== undefined) {
          if (!validImage(data.image) || seq !== cursor) throw Error();
          setStill(data.image);
        } else if (!watching && !renew) {
          const last = list.slice().reverse().find(hasImage);
          if (last) {
            select(last.seq);
            return;
          }
        }
        setLoading(false);
        clearTimeout(deadline);
        deadline = window.setTimeout(() => close('lost'), 9000);
        renewal = window.setTimeout(() => void readTimeline(undefined, true), 4000);
      } catch {
        if (!request.signal.aborted) close('unavailable');
      }
    }
    function select(seq: number) {
      if (!valid()) return;
      cancelRead();
      cursor = seq;
      setSelected(seq);
      setStill(undefined);
      setLoading(true);
      void readTimeline(seq);
    }
    controls.current = {
      select,
      resume: () => {
        if (!watching || !valid()) return;
        cancelRead();
        cursor = undefined;
        setSelected(undefined);
        setStill(undefined);
        setLoading(false);
        setExpiresAt(null);
      },
    };
    async function watch() {
      try {
        const response = await watchFn({ ...local, signal: life.signal, data: { taskId } });
        if (!valid()) return;
        const grant = response.data.data;
        if (!response.data.ok || !grant || !/^[a-zA-Z0-9_-]{43}$/.test(grant.ticket)) throw Error();
        const address = new URL(grant.url);
        if (
          address.protocol !== 'wss:' ||
          address.host !== location.host ||
          address.username ||
          address.password ||
          address.search ||
          address.hash ||
          !address.pathname.endsWith('/mobile-media/view/' + taskId)
        )
          throw Error();
        const handlers = {
          taskUrl: grant.url,
          taskId,
          phase(next: MediaPhase) {
            if (!valid()) return;
            if (next === 'lost' || next === 'ended') return close(next);
            setPhase(next);
            if (next === 'live' && cursor === undefined) setLoading(false);
          },
          mode(mode: 'live' | 'frames') {
            if (!valid()) return;
            setPhase(mode === 'live' ? 'live' : 'fallback');
            if (cursor === undefined) setLoading(false);
          },
          stats(sample: VideoStats) {
            if (valid() && Number.isFinite(sample.fps)) setFps(Math.round(sample.fps));
          },
          timeline(event: TaskMediaEvent, src?: string) {
            if (!valid()) return;
            if (!validEvent(event) || event.seq <= lastSeq || (hasImage(event) && !validImage(src)))
              return close('lost');
            lastSeq = event.seq;
            setEvents((previous) => [...previous.slice(-1999), event]);
            if (hasImage(event)) setLatest(src);
          },
        };
        if (!target) return;
        disconnect = connectMedia(grant.ticket, target, handlers);
        if (!valid()) disconnect();
      } catch {
        close('unavailable');
      }
    }
    // StrictMode can mount and dispose an effect before the first request.
    queueMicrotask(() => {
      if (!valid()) return leave();
      if (watching) void watch();
      else void readTimeline();
    });
    return () => {
      dispose();
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener(TOTP_GATE_REQUIRED_EVENT, leave);
    };
  }, [session, stop, taskId, watching, target, picture]);

  const src = selected !== undefined ? still : phase === 'fallback' ? latest : undefined;
  // No storage, cross-origin fetches or reusable image links. Revoke each replaced frame.
  useLayoutEffect(() => {
    const img = picture;
    if (!src || !img) return;
    const bytes = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(
      new Blob([bytes], { type: src.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/webp' }),
    );
    img.src = url;
    return () => {
      img.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [src, picture]);
  return {
    video,
    image,
    hasPicture: !!src,
    watching,
    phase,
    events,
    selected,
    expiresAt,
    loading,
    fps,
    select: (seq: number) => controls.current?.select(seq),
    resume: () => controls.current?.resume(),
  };
}
