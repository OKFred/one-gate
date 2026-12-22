import { createRoot } from 'react-dom/client';
import { mobile } from '../../../locales/zh-CN/mobile';
import TheStreamViewer from '../components/iphone/TheStreamViewer';
import { connectMedia } from '../components/iphone/media';

// Only the loopback test runner injects these one-time grants, before page scripts run.
declare global {
  interface Window {
    previewGrant?: { viewer: string; publisher?: string };
  }
}

const grant = window.previewGrant;
delete window.previewGrant;
if (!grant || location.protocol !== 'https:' || location.hostname !== '127.0.0.1')
  throw new Error('Missing test session');

if (grant.publisher) {
  const pattern = document.createElement('canvas');
  pattern.width = 480;
  pattern.height = 854;
  const ctx = pattern.getContext('2d')!;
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
  };
  draw();
  const timer = setInterval(draw, 1000 / 15);
  const track = pattern.captureStream(15).getVideoTracks()[0];
  connectMedia(grant.publisher, track, { phase: () => clearInterval(timer), stats: () => {} });
}

const label = (key: string) => mobile[('mobile.iphone.media.' + key) as keyof typeof mobile];
createRoot(document.querySelector('main')!).render(
  <TheStreamViewer label={label} ticket={grant.viewer} />,
);
