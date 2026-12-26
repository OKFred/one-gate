import type { Page, WebSocketRoute } from '@playwright/test';
import { fulfillOk } from '../../../../../__tests__/e2e/support/cloudflare-home-fixture';
import {
  createFixtureScenarioBundle,
  fixtureTaskIdentity,
  installMobileTaskRuntimeFixture,
  runtimePermissions,
} from '../../../../../__tests__/e2e/support/mobile-task-runtime-fixture';

const clientId = 'fixture-device-one';
export const runningId = 'task-running-01';
export const finishedId = fixtureTaskIdentity(27).taskId;
const steps = [
  'session.ready',
  'screen.capture',
  'view.inspect',
  'action.complete',
  'state.verify',
  'result.capture',
];
const events = steps.map((step, i) => ({
  step,
  seq: i + 1,
  elapsedMs: 380 + i * 1350,
  type: i % 2 ? 'frame' : 'step',
}));
const archived = [
  ...events,
  { step: 'session.interrupted', seq: 7, elapsedMs: 8920, type: 'exception' },
];

/** Draw a synthetic device surface. No screenshots or video tracks from a real device. */
function syntheticImages() {
  return [2, 4, 6, 7].map((sequence) => {
    const canvas = document.createElement('canvas');
    canvas.width = 420;
    canvas.height = 860;
    const ctx = canvas.getContext('2d')!;
    const box = (x: number, y: number, w: number, h: number, r: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fill();
    };
    const label = (s: string, x: number, y: number, size: number, color: string, weight = 550) => {
      ctx.fillStyle = color;
      ctx.font = weight + ' ' + size + 'px "Microsoft YaHei",sans-serif';
      ctx.fillText(s, x, y);
    };
    const ink = '#172940';
    const soft = '#657590';
    const accent = sequence === 7 ? '#c64029' : '#126963';
    box(0, 0, 420, 860, 31, '#eef3fb');
    label('09:41', 25, 38, 18, ink, 700);
    box(150, 14, 120, 32, 16, '#132034');
    label('5G   ▰', 339, 38, 17, ink);
    label('模拟设备', 25, 110, 33, ink, 700);
    label('SYNTHETIC  /  01', 26, 145, 15, soft, 700);
    box(24, 180, 372, 285, 27, '#ffffff');
    label('诊断进度', 47, 227, 22, ink);
    ctx.lineWidth = 16;
    ctx.lineCap = 'round';
    for (const [value, color] of [
      [1, '#e0ecee'],
      [Math.min(sequence, 6) / 6, accent],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(210, 338, 86, -Math.PI / 2, -Math.PI / 2 + value * Math.PI * 2);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    label(
      sequence === 7 ? '中断' : Math.round((sequence * 100) / 6) + '%',
      210,
      349,
      36,
      accent,
      700,
    );
    ctx.textAlign = 'start';
    for (const [index, text] of ['连接检查', '界面响应', '状态校验'].entries()) {
      const y = 488 + index * 83;
      box(24, y, 372, 70, 17, '#fff');
      label(text, 47, y + 44, 20, ink);
      label(
        sequence === 7 && index === 2 ? '异常' : sequence >= 2 * (index + 1) ? '通过' : '等待',
        330,
        y + 44,
        18,
        sequence === 7 && index === 2 ? accent : sequence >= 2 * (index + 1) ? '#126963' : soft,
        700,
      );
    }
    label('演示画面  ·  无真实设备数据', 88, 783, 18, soft);
    box(140, 831, 140, 6, 3, ink);
    return canvas.toDataURL('image/webp', 0.95);
  });
}

async function answer(page: Page, offer: RTCSessionDescriptionInit, src: string) {
  return page.evaluate(
    async ({ offer, src }) => {
      const peer = new RTCPeerConnection({ iceServers: [] });
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 420;
      canvas.height = 860;
      const context = canvas.getContext('2d')!;
      let tick = 0;
      const paint = () => {
        context.drawImage(image, 0, 0);
        context.fillStyle = '#18a88c';
        context.fillRect(28, 805, 20 + (tick % 345), 5);
        tick += 6;
      };
      paint();
      const timer = window.setInterval(paint, 80);
      const stream = canvas.captureStream(12);
      window.addEventListener(
        'stop-fixture-stream',
        () => {
          clearInterval(timer);
          for (const track of stream.getTracks()) track.stop();
          peer.close();
        },
        { once: true },
      );
      await peer.setRemoteDescription(offer);
      const sender = peer.getTransceivers()[0];
      sender.direction = 'sendonly';
      await sender.sender.replaceTrack(stream.getVideoTracks()[0]);
      await peer.setLocalDescription(await peer.createAnswer());
      if (peer.iceGatheringState !== 'complete')
        await new Promise<void>((resolve) => {
          peer.onicegatheringstatechange = () => {
            if (peer.iceGatheringState === 'complete') resolve();
          };
        });
      return peer.localDescription!.toJSON();
    },
    { offer, src },
  );
}

export async function mediaFixture(
  page: Page,
  { rtc = false, access = ['watch', 'replay', 'erase'] } = {},
) {
  const bundle = createFixtureScenarioBundle();
  const fixture = await installMobileTaskRuntimeFixture(page, {
    scenarioBundles: [bundle],
    permissions: [
      ...runtimePermissions,
      ...access.map((action) => 'admin.mobile.async_task:' + action),
    ],
    langCode: 'zh-CN',
  });
  const snapshot = fixture.runtime[clientId].snapshot!;
  snapshot.queued = [];
  const state = {
    fixture,
    watch: [] as string[],
    reads: [] as { taskId: string; seq?: number }[],
    erase: [] as string[],
    denied: false,
    expiresAt: Date.now() + 7 * 86400_000,
    removed: false,
    wrongGrant: false,
    socket: undefined as WebSocketRoute | undefined,
    closes: 0,
  };
  const shots: string[] = [];
  const photo = (seq: number) => shots[seq === 7 ? 3 : seq / 2 - 1];
  await page.route('**/api/v1/admin/mobile/async-task/watch', (route) => {
    const { taskId } = route.request().postDataJSON() as { taskId: string };
    state.watch.push(taskId);
    const host = new URL(page.url()).host;
    return route.fulfill(
      fulfillOk({
        ticket: 'f'.repeat(43),
        url:
          'wss://' + host + '/api/v1/mobile-media/view/' + (state.wrongGrant ? finishedId : taskId),
      }),
    );
  });
  await page.routeWebSocket(/\/api\/v1\/mobile-media\/view\//u, (ws) => {
    state.socket = ws;
    const send = (v: unknown) => ws.send(JSON.stringify(v));
    const timer = setInterval(() => send({ type: 'lease' }), 1400);
    timer.unref();
    ws.onClose(() => {
      state.closes++;
      clearInterval(timer);
    });
    if (rtc) {
      ws.onMessage(async (msg) => {
        const offer = JSON.parse(String(msg)) as RTCSessionDescriptionInit;
        if (offer.type === 'offer') send(await answer(page, offer, photo(6)));
      });
      send({ type: 'ready', iceServers: [] });
    } else send({ type: 'frames' });
    for (const event of events) {
      send({
        type: event.type,
        event,
        ...(event.type === 'frame' ? { image: photo(event.seq) } : {}),
      });
    }
  });
  await page.route('**/api/v1/admin/mobile/async-task/replay', (route) => {
    const request = route.request().postDataJSON() as { taskId: string; seq?: number };
    state.reads.push(request);
    if (state.denied)
      return route.fulfill({ status: 403, json: { ok: false, message: 'fixture denied' } });
    return route.fulfill(
      fulfillOk({
        expired: false,
        expiresAt: request.taskId === finishedId ? state.expiresAt : null,
        events: state.removed ? [] : request.taskId === finishedId ? archived : events,
        ...(request.seq ? { image: photo(request.seq) } : {}),
      }),
    );
  });
  await page.route('**/api/v1/admin/mobile/async-task/erase', (route) => {
    const { taskId } = route.request().postDataJSON() as { taskId: string };
    state.erase.push(taskId);
    state.removed = true;
    return route.fulfill(fulfillOk(true));
  });
  const { bundleId, bundleVersion, artifactSha256 } = bundle;
  await page.route('**/api/v1/admin/mobile/async-task/list', (route) =>
    route.fulfill(
      fulfillOk({
        list: [
          {
            ...fixtureTaskIdentity(27),
            clientId,
            scriptId: bundle.manifest.scripts[0].scriptId,
            scriptVersion: 1,
            protocolVersion: 2,
            script: JSON.stringify({
              scenario: { bundleId, bundleVersion, artifactSha256 },
              sessionId: snapshot.sessionId,
            }),
            paramsJson: '{}',
            status: 'FAILURE',
            finishedAtUtc: Date.now() - 30000,
            resultDataJson: '{}',
          },
        ],
      }),
    ),
  );
  await page.goto('/#/admin/mobile/device');
  shots.push(...(await page.evaluate(syntheticImages)));
  await page
    .getByRole('row')
    .filter({ hasText: clientId })
    .getByRole('button', { name: '设备状态', exact: true })
    .click();
  await page.getByRole('tab', { name: '当前任务与队列', exact: true }).click();
  await page.getByTestId('device-task-' + runningId).waitFor();
  return state;
}
