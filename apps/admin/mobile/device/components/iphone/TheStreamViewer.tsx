import { useEffect, useRef, useState } from 'react';
import { Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import { connectMedia, type MediaPhase, type VideoStats } from './media';

type Shot = { frame: number; image: string };
type Props = { ticket: string; label: (key: string) => string };

/** Only for explicitly authorized test patterns. No signal handler can start an RPA task. */
export default function TheStreamViewer({ ticket, label }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = useState<MediaPhase>('connecting');
  const [stats, setStats] = useState<VideoStats>();
  const [shots, setShots] = useState<Shot[]>([]);
  const [cursor, setCursor] = useState<Shot>();
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    const video = ref.current;
    if (!video || closed) return;
    let alive = true;
    let last = -1;
    const canvas = document.createElement('canvas');
    const disconnect = connectMedia(ticket, video, {
      phase(next) {
        if (!alive) return;
        setPhase(next);
        if (next === 'lost') {
          setCursor(undefined);
          setShots([]);
        }
      },
      stats(sample) {
        if (!alive) return;
        setStats(sample);
        if (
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
        const shot = { frame: last, image: canvas.toDataURL('image/webp', 0.9) };
        setShots((s) => [...s.slice(-5), shot]);
      },
    });
    return () => {
      alive = false;
      disconnect();
      canvas.width = 0;
    };
  }, [ticket, closed]);

  return (
    <Paper
      component="section"
      variant="outlined"
      data-testid="rtc-viewer"
      data-phase={phase}
      data-frames={stats?.frames ?? 0}
      data-route={stats?.route}
      sx={{ maxWidth: 900, mx: 'auto', p: { xs: 1.5, sm: 3 }, borderRadius: 4 }}
    >
      <Stack spacing={2}>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            {label('title')}
          </Typography>
          <Chip size="small" color="warning" label={label('lab')} />
          <Chip
            role="status"
            label={label(phase)}
            color={phase === 'live' ? 'success' : 'default'}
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
            ) : (
              phase !== 'live' && (
                <Typography sx={{ position: 'absolute' }}>{label(phase)}</Typography>
              )
            )}
          </Box>
          <Stack spacing={1.5}>
            <Typography sx={{ fontWeight: 650 }}>{label('transport')}</Typography>
            {[
              ['codec', stats?.codec],
              ['route', stats?.route],
              ['frames', stats?.frames],
              ['fps', stats?.fps],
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
              {label('notice')}
            </Typography>
            {cursor && (
              <Button variant="contained" onClick={() => setCursor(undefined)}>
                {label(phase === 'live' ? 'back' : 'result')}
              </Button>
            )}
            <Button
              variant="outlined"
              disabled={closed}
              onClick={() => {
                setClosed(true);
                setCursor(undefined);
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
              #{shot.frame}
            </Button>
          ))}
        </Box>
      </Stack>
    </Paper>
  );
}
