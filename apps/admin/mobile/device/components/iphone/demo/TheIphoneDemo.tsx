import { useEffect, useRef, useState } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import TheShopScreen from './TheShopScreen';
import TheIcon from './TheIcon';
import css from './demo.css?inline';
import {
  basket,
  budget,
  clock,
  endTick,
  frameIndex,
  frames,
  money,
  prices,
  products,
  sampleMs,
  stopTick,
} from './simulation';

interface DemoProps {
  m: (key: string) => string;
  onClose?: () => void;
  standalone?: boolean;
}

const steps = [...frames, { key: 'checkout', tick: endTick }];
const initial = {
  tick: 0,
  cursor: null as number | null,
  paused: false,
  playing: false,
  zoom: false,
};

export default function TheIphoneDemo({ m, onClose, standalone }: DemoProps) {
  const label = (key: string) => m('demo.' + key);
  const viewer = useRef<HTMLDivElement>(null);
  const [state, setState] = useState(initial);
  const { tick, cursor, paused, playing, zoom } = state;
  const last = frameIndex(tick);
  const stopped = tick >= stopTick;
  const done = tick >= endTick;
  const mode = cursor !== null ? 'replay' : stopped ? 'stopped' : 'live';
  const frame = cursor === null ? tick : frames[cursor].tick;
  const cart = basket(tick);

  useEffect(() => {
    if (paused || done) return;
    const timer = window.setInterval(() => {
      setState((previous) => {
        const tick = Math.min(previous.tick + 1, endTick);
        return {
          ...previous,
          tick,
          zoom: previous.zoom && (tick < stopTick || previous.cursor !== null),
        };
      });
    }, sampleMs);
    return () => window.clearInterval(timer);
  }, [paused, done]);

  // Replaying existing frames moves a read cursor without rewinding or pausing the task.
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setState((previous) => {
        if (previous.cursor === null || !previous.playing) return previous;
        const last = frameIndex(previous.tick);
        const cursor = Math.min(previous.cursor + 1, last);
        return { ...previous, cursor, playing: cursor < last };
      });
    }, 1800);
    return () => window.clearInterval(timer);
  }, [playing]);

  function select(index: number | null, play = false) {
    setState((previous) => ({
      ...previous,
      cursor: index,
      playing: play,
      zoom: index !== null && previous.zoom,
    }));
    viewer.current?.scrollIntoView({ block: 'nearest' });
  }
  function togglePlayback() {
    if (playing) select(cursor);
    else select(cursor === null || cursor === last ? 0 : cursor, true);
  }
  function toggleZoom() {
    setState((previous) => ({ ...previous, zoom: !previous.zoom }));
  }

  const content = (
    <section
      className={zoom ? 'sim enlarged' : 'sim'}
      data-testid="iphone-demo"
      data-tick={tick}
      data-mode={mode}
      data-frame={mode === 'stopped' ? undefined : frame}
    >
      <div className="sim-head">
        <div className="sim-id">
          <div className="sim-logo">
            <TheIcon name="phone" />
          </div>
          <div>
            <div className="sim-title">
              <h3>{label('title')}</h3>
              <span>{label('badge')}</span>
            </div>
            <p>{label('privacy')}</p>
          </div>
        </div>
        <div className="sim-actions">
          {!done && (
            <Button
              variant="contained"
              disableElevation
              className="sim-run"
              onClick={() => setState((previous) => ({ ...previous, paused: !previous.paused }))}
            >
              <TheIcon name={paused ? 'play' : 'pause'} />
              {label(paused ? 'resume' : 'pause')}
            </Button>
          )}
          <Button variant="outlined" color="inherit" onClick={() => setState(initial)}>
            <TheIcon name="reset" />
            {label('restart')}
          </Button>
          {!standalone && (
            <Button className="sim-icon sim-close" aria-label={label('close')} onClick={onClose}>
              <TheIcon name="close" />
            </Button>
          )}
        </div>
      </div>
      <div className="sim-body">
        <div ref={viewer} className={'sim-view ' + mode}>
          {mode !== 'stopped' ? (
            <>
              <div className="sim-badge">
                <i></i>
                {label(mode === 'live' && paused ? 'paused' : mode)}
              </div>
              <time>
                {clock(frame)}.{frame % 2 ? 5 : 0}
              </time>
              <div className="sim-phone" data-testid="demo-screen">
                <TheShopScreen tick={frame} label={label} />
              </div>
              <Button
                className="sim-icon sim-zoom"
                aria-label={label(zoom ? 'shrink' : 'zoom')}
                onClick={toggleZoom}
              >
                <TheIcon name={zoom ? 'shrink' : 'expand'} />
              </Button>
            </>
          ) : (
            <div className="sim-stop" role="status">
              <TheIcon name="shield" />
              <strong>{label(done ? 'done' : 'stopped')}</strong>
              <span>{label(done ? 'summary' : 'safe')}</span>
              <Button variant="outlined" color="inherit" onClick={togglePlayback}>
                <TheIcon name="play" />
                {label('play')}
              </Button>
            </div>
          )}
          {mode === 'live' && <div className="sim-rate">2 FPS</div>}
          {cursor !== null && (
            <div className="sim-controls">
              <Button
                className="sim-icon"
                disabled={cursor === 0}
                aria-label={label('prev')}
                onClick={() => select(cursor - 1)}
              >
                <TheIcon name="prev" />
              </Button>
              <span>
                {cursor + 1} / {last + 1}
              </span>
              <Button
                className="sim-icon"
                disabled={cursor === last}
                aria-label={label('next')}
                onClick={() => select(cursor + 1)}
              >
                <TheIcon name="next" />
              </Button>
              <Button onClick={() => select(null)}>{label(stopped ? 'return' : 'back')}</Button>
            </div>
          )}
        </div>
        <div className="sim-side">
          <div className="sim-track">
            <div className="sim-row">
              <h4>{label('timeline')}</h4>
              <time>
                {clock(tick)} <span>/ {clock(endTick)}</span>
              </time>
            </div>
            <ol>
              {steps.map((step, i) => {
                const current =
                  (i === last && !stopped) || (i === frames.length && stopped && !done);
                return (
                  <li
                    key={step.key}
                    className={[
                      tick >= step.tick ? 'reached' : '',
                      current ? 'current' : '',
                      cursor === i ? 'focused' : '',
                    ].join(' ')}
                  >
                    <button
                      type="button"
                      disabled={tick < step.tick || i === frames.length}
                      data-testid={i < frames.length ? 'demo-step' : undefined}
                      aria-pressed={i < frames.length ? cursor === i : undefined}
                      onClick={() => select(i)}
                    >
                      <span className="sim-mark">
                        {tick >= step.tick && <TheIcon name="check" />}
                      </span>
                      {label('stage.' + step.key)}
                      <time>{clock(step.tick)}</time>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="sim-list">
            <div className="sim-row">
              <h4>{label('request')}</h4>
              <span>
                {label('budget')} {money(budget)}
              </span>
            </div>
            {products.slice(0, 2).map((product, i) => (
              <div key={product} className={cart.count <= i ? 'sim-line pending' : 'sim-line'}>
                <span>{label(product)}</span>
                <small>{label(i ? 'preference' : 'required')}</small>
                {cart.count > i && <span>× 1</span>}
                <span>{cart.count > i ? money(prices[i]) : label('ready')}</span>
              </div>
            ))}
            <div className="sim-row sim-sum">
              <span>{label('total')}</span>
              <strong>{money(cart.total)}</strong>
            </div>
            <div className="sim-meter">
              <div style={{ width: (cart.total / budget) * 100 + '%' }}></div>
            </div>
          </div>
        </div>
      </div>
      <div className="sim-film">
        <div className="sim-row">
          <h4>
            {label('strip')}{' '}
            <span>
              {last + 1} / {frames.length}
            </span>
          </h4>
          <Button disabled={last < 1} onClick={togglePlayback}>
            <TheIcon name={playing ? 'pause' : 'play'} />
            {label(playing ? 'pauseReplay' : 'play')}
          </Button>
        </div>
        <div className="sim-frames">
          {frames.map((shot, i) => (
            <button
              key={shot.key}
              type="button"
              data-testid="demo-keyframe"
              disabled={i > last}
              aria-pressed={i === cursor}
              className={mode === 'live' && i === last ? 'latest' : undefined}
              onClick={() => select(i)}
            >
              {i <= last ? (
                <div className="sim-phone" aria-hidden="true">
                  <TheShopScreen tick={shot.tick} label={label} />
                </div>
              ) : (
                <TheIcon name="camera" />
              )}
              <span>
                {label('frame.' + shot.key)}
                <time>{clock(shot.tick)}</time>
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
  return (
    <>
      <style>{css}</style>
      {standalone ? (
        <div className="iphone-demo">{content}</div>
      ) : (
        <Dialog
          open
          maxWidth={false}
          aria-label={label('title')}
          slotProps={{
            paper: {
              className: 'iphone-demo',
              sx: (theme) => ({ colorScheme: theme.palette.mode }),
            },
            backdrop: { sx: { backgroundColor: '#0b162698', backdropFilter: 'blur(5px)' } },
          }}
          onClose={(_, reason) => {
            if (zoom && reason === 'escapeKeyDown') toggleZoom();
            else onClose?.();
          }}
        >
          {content}
        </Dialog>
      )}
    </>
  );
}
