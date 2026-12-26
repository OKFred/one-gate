import { useEffect, useRef, useState } from 'react';
import { Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import { connectMedia, type MediaPhase, type VideoStats } from './media';

type Shot = { frame: string; image: string };
type Props = {
  ticket: string;
  frameTicket?: string;
  label: (key: string) => string;
  sampleMode?: 'calculator' | 'fixture';
};

/** Neither video nor replay controls can dispatch a device task. */
export default function TheStreamViewer({ ticket, frameTicket, label, sampleMode }: Props) {
  const calculator = sampleMode === 'calculator';
  const sampled = Boolean(sampleMode);
  const ref = useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = useState<MediaPhase>('connecting');
  const [stats, setStats] = useState<VideoStats>();
  const [shots, setShots] = useState<Shot[]>([]);
  const [cursor, setCursor] = useState<Shot>();
  const [closed, setClosed] = useState(false);
  const [latest, setLatest] = useState<string>();
  const [webp, setWebp] = useState(0);
  useEffect(() => {
    const video = ref.current;
    if (!video || closed) return;
    let alive = true;
    let live = false;
    let last = -1;
    const canvas = document.createElement('canvas');
    const remember = (shot: Shot) => setShots((s) => [...s.slice(-5), shot]);
    const receive = (seconds: number) => {
      if (!alive || !live || document.hidden) return;
      // Only this fixed, cropped calculator feed uses one IDR per sampled action.
      if (video.videoWidth !== 480 || video.videoHeight !== 656) {
        disconnect();
        return;
      }
      canvas.width = 480;
      canvas.height = 656;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      remember({
        frame: seconds.toFixed(1) + ' s',
        image: canvas.toDataURL('image/webp', 0.95),
      });
    };
    const disconnect = connectMedia(
      ticket,
      video,
      {
        presented: sampled ? receive : undefined,
        phase(next) {
          if (!alive) return;
          live = next === 'live';
          setPhase(next);
          if (next !== 'fallback') setLatest(undefined);
          if (next === 'lost' || next === 'ended') {
            canvas.width = 0;
            setCursor(undefined);
            setShots([]);
            setClosed(true);
          }
        },
        stats(sample) {
          if (!alive) return;
          setStats(sample);
          if (
            sampled ||
            !live ||
            !sample.frames ||
            !video.videoWidth ||
            video.readyState < 2 ||
            (sample.frames - last < 10 && last !== -1)
          )
            return;
          last = sample.frames;
          canvas.width = 240;
          canvas.height = Math.round((canvas.width * video.videoHeight) / video.videoWidth);
          canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
          remember({ frame: String(last), image: canvas.toDataURL('image/webp', 0.9) });
        },
      },
      frameTicket
        ? {
            ticket: frameTicket,
            receive(image, count) {
              if (!alive) return;
              setLatest(image);
              setWebp(count);
              remember({ frame: 'W' + count, image });
            },
          }
        : undefined,
    );
    return () => {
      alive = false;
      disconnect();
      canvas.width = 0;
    };
  }, [ticket, frameTicket, closed, sampled]);

  return (
    <Paper
      component="section"
      variant="outlined"
      data-testid="rtc-viewer"
      data-phase={phase}
      data-frames={stats?.frames ?? 0}
      data-webp={webp}
      data-route={stats?.route}
      sx={{ maxWidth: 900, mx: 'auto', p: { xs: 1.5, sm: 3 }, borderRadius: 4 }}
    >
      <Stack spacing={2}>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            {label('title')}
          </Typography>
          <Chip
            size="small"
            color={calculator ? 'info' : 'warning'}
            label={label(calculator ? 'calculator' : 'lab')}
          />
          <Chip
            role="status"
            label={cursor ? label('reviewing') : label(phase)}
            color={phase === 'live' ? 'success' : phase === 'fallback' ? 'warning' : 'default'}
            sx={{ ml: 'auto' }}
          />
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1.1fr 1fr' }, gap: 2 }}>
          <Box
            sx={{
              position: 'relative',
              display: 'grid',
              placeItems: 'center',
              borderRadius: 3,
              bgcolor: '#102135',
              color: 'white',
              minHeight: 350,
            }}
          >
            <video
              ref={ref}
              muted
              autoPlay
              playsInline
              disablePictureInPicture
              style={{
                height: 'min(56vh,510px)',
                maxWidth: '100%',
                maxHeight: 510,
                visibility: cursor || phase !== 'live' ? 'hidden' : 'visible',
              }}
            />
            {cursor ? (
              <Box
                component="img"
                alt={label('replay')}
                src={cursor.image}
                sx={{ position: 'absolute', maxHeight: '100%', maxWidth: '100%' }}
              />
            ) : phase === 'fallback' && latest ? (
              <Box
                component="img"
                data-testid="rtc-fallback"
                alt={label('fallback')}
                src={latest}
                sx={{ position: 'absolute', maxHeight: '100%', maxWidth: '100%' }}
              />
            ) : (
              phase !== 'live' && (
                <Typography sx={{ position: 'absolute' }}>{label(phase)}</Typography>
              )
            )}
          </Box>
          <Stack spacing={1.5}>
            {phase === 'fallback' && (
              <Typography role="status" color="warning.main" variant="body2">
                {label('fallbackNotice')}
              </Typography>
            )}
            <Typography sx={{ fontWeight: 650 }}>{label('transport')}</Typography>
            {[
              ['codec', stats?.codec],
              ['route', stats?.route],
              ['frames', sampled ? Math.max(shots.length, stats?.frames ?? 0) : stats?.frames],
              sampled ? ['lastSample', shots.at(-1)?.frame] : ['fps', stats?.fps],
              ['lostPackets', stats?.lost],
            ].map(([key, value]) => (
              <Stack
                key={key}
                direction="row"
                sx={{
                  justifyContent: 'space-between',
                  borderBottom: 1,
                  borderColor: 'divider',
                  pb: 1,
                }}
              >
                <Typography color="text.secondary">{label(String(key))}</Typography>
                <Typography sx={{ fontWeight: 600 }}>{value ?? '—'}</Typography>
              </Stack>
            ))}
            <Typography color="text.secondary" variant="body2">
              {label(calculator ? 'calculatorNotice' : 'notice')}
            </Typography>
            {cursor && (
              <Button variant="contained" onClick={() => setCursor(undefined)}>
                {label('back')}
              </Button>
            )}
            <Button
              variant="outlined"
              disabled={closed}
              onClick={() => {
                setClosed(true);
                setCursor(undefined);
                setLatest(undefined);
                setShots([]);
                setPhase('ended');
              }}
            >
              {label('close')}
            </Button>
          </Stack>
        </Box>
        <Typography sx={{ fontWeight: 650 }}>{label('replay')}</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0,1fr))', gap: 1 }}>
          {shots.map((shot) => (
            <Button
              key={shot.frame}
              variant="outlined"
              aria-pressed={cursor === shot}
              data-testid="rtc-shot"
              sx={{
                p: 0.5,
                minWidth: 0,
                flexDirection: 'column',
                borderWidth: cursor === shot ? 2 : 1,
              }}
              onClick={() => setCursor(shot)}
            >
              <Box
                component="img"
                src={shot.image}
                alt=""
                sx={{ height: 72, maxWidth: '100%', objectFit: 'contain' }}
              />
              {sampled ? shot.frame : '#' + shot.frame}
            </Button>
          ))}
        </Box>
      </Stack>
    </Paper>
  );
}
