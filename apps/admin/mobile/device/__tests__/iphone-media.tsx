import { createRoot } from 'react-dom/client';
import { mobile } from '../../../locales/zh-CN/mobile';
import TheStreamViewer from '../components/iphone/TheStreamViewer';
import { connectMedia } from '../components/iphone/media';

// Only the loopback test runner injects these one-time grants, before page scripts run.
declare global {
  interface Window {
    previewGrant?: {
      viewer: string;
      calculator?: boolean;
      sampled?: boolean;
      publisher?: string;
      frameViewer?: string;
      framePublisher?: string;
      pauseMs?: number;
    };
  }
}

const grant = window.previewGrant;
delete window.previewGrant;
if (!grant || location.protocol !== 'https:' || location.hostname !== '127.0.0.1')
  throw new Error('Missing test session');
if (!!grant.frameViewer !== !!grant.framePublisher || (grant.frameViewer && !grant.publisher))
  throw new Error('Frame grants require a synthetic publisher');

if (grant.publisher) {
  const pattern = document.createElement('canvas');
  pattern.width = 480;
  pattern.height = grant.sampled ? 656 : 854;
  const ctx = pattern.getContext('2d')!;
  const video = document.createElement('canvas');
  video.width = pattern.width;
  video.height = pattern.height;
  const rtc = video.getContext('2d')!;
  const track = video.captureStream(0).getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  let pausedUntil = 0;
  const pause = () => {
    pausedUntil = performance.now() + Math.min(15000, grant.pauseMs ?? 0);
  };
  if (grant.framePublisher && grant.pauseMs)
    window.addEventListener('pause-synthetic-rtc', pause, { once: true });
  let n = 0;
  const draw = () => {
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = ['#003f49', '#237e75', '#9ad9bf', '#fff4d2'][(i + Math.floor(n / 15)) % 4];
      ctx.fillRect((i % 2) * 240, Math.floor(i / 2) * 427, 240, 427);
    }
    ctx.fillStyle = '#101f35';
    ctx.fillRect(45, 375, 390, 104);
    ctx.fillStyle = 'white';
    ctx.font = '600 30px monospace';
    ctx.fillText('ONE GATE  /  ' + String(n++).padStart(4, '0'), 76, 438);
    if (performance.now() >= pausedUntil) {
      rtc.drawImage(pattern, 0, 0);
      track.requestFrame();
    }
  };
  draw();
  const timer = setInterval(draw, grant.sampled ? 1040 : 1000 / 15);
  connectMedia(
    grant.publisher,
    track,
    {
      phase: () => {
        clearInterval(timer);
        window.removeEventListener('pause-synthetic-rtc', pause);
      },
      stats: () => {},
    },
    grant.framePublisher ? { ticket: grant.framePublisher, source: pattern } : undefined,
  );
}

const label = (key: string) => mobile[('mobile.iphone.media.' + key) as keyof typeof mobile];
createRoot(document.querySelector('main')!).render(
  <TheStreamViewer
    label={label}
    ticket={grant.viewer}
    frameTicket={grant.frameViewer}
    sampleMode={grant.sampled ? 'fixture' : grant.calculator ? 'calculator' : undefined}
  />,
);
