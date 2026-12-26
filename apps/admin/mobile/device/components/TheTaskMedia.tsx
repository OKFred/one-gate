import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Stack,
  Typography,
  useMediaQuery,
} from '@mui/material';
import {
  Close,
  DeleteOutlined,
  FiberManualRecord,
  History,
  ImageOutlined,
  LiveTv,
  ReportProblemOutlined,
  RadioButtonUnchecked,
  VideocamOffOutlined,
} from '@mui/icons-material';
import dayjs from 'dayjs';
import { eraseFn } from '@/api/admin/mobile/async-task';
import { ConfirmationDialog } from '@/components/Notification/ConfirmationDialog';
import { permissions, usePermission } from '@/hooks/usePermission';
import { useTranslation } from '@/hooks/useTranslation';
import {
  captureAuthSession,
  isCurrentAuthSession,
  subscribeAuthChanges,
  TOTP_GATE_REQUIRED_EVENT,
} from '@/utils/auth';
import { hasImage, useTaskMedia, type Session, type Reason } from './useTaskMedia';

type Identity = { clientId: string; taskId: string };
type Access = { watch: boolean; replay: boolean; erase: boolean };
const acl = permissions.admin.mobile.async_task;
const timecode = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return (
    String(Math.floor(seconds / 60)).padStart(2, '0') +
    ':' +
    String(seconds % 60).padStart(2, '0') +
    '.' +
    String(Math.floor(ms / 100) % 10)
  );
};

function TheMediaViewer({
  clientId,
  taskId,
  replay,
  session,
  stop,
}: Identity & { replay: boolean; session: Session; stop: (reason: Reason) => void }) {
  const t = useTranslation();
  const mobile = useMediaQuery('(max-width: 760px)');
  const media = useTaskMedia(taskId, session, stop);
  const { events, watching, phase, selected, loading } = media;
  const reviewing = selected !== undefined;
  const live = watching && !reviewing && phase === 'live';
  const focus = events.find((event) => event.seq === selected);
  const label =
    focus?.type === 'exception' ? 'exception' : reviewing || !watching ? 'reviewing' : phase;
  const newest = events.at(-1)?.seq;
  const close = () => stop('closed');

  return (
    <Dialog
      open
      fullWidth
      maxWidth="md"
      fullScreen={mobile}
      onClose={close}
      aria-labelledby="task-media-title"
      data-testid="task-media-dialog"
      slotProps={{ paper: { sx: { overflow: 'hidden', borderRadius: mobile ? 0 : 3 } } }}
    >
      <DialogTitle component="div" sx={{ px: { xs: 2, sm: 3 }, py: 1.6 }}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography
              variant="h6"
              id="task-media-title"
              sx={{ fontSize: { xs: 18, sm: 20 }, fontWeight: 650 }}
            >
              {watching ? t('mobile.media.watch') : t('mobile.media.replay')}
            </Typography>
            <Typography variant="body2" color="text.secondary" noWrap>
              {clientId} · {mobile && taskId.length > 18 ? '…' + taskId.slice(-12) : taskId}
            </Typography>
          </Box>
          <IconButton onClick={close} aria-label={t('mobile.media.close')}>
            <Close />
          </IconButton>
        </Stack>
      </DialogTitle>
      <Divider />
      <DialogContent
        sx={{
          p: 0,
          display: 'grid',
          gridTemplateColumns: mobile ? 'minmax(0,1fr)' : 'minmax(0,1.5fr) minmax(300px,1fr)',
          gridTemplateRows: mobile
            ? 'minmax(180px,49dvh) minmax(122px,1fr)'
            : 'minmax(360px,min(68dvh,640px))',
          minHeight: 0,
        }}
      >
        <Box
          sx={{
            position: 'relative',
            minWidth: 0,
            overflow: 'hidden',
            bgcolor: '#101721',
            color: '#fff',
            display: 'grid',
            gridTemplateRows: 'auto minmax(0,1fr) auto',
            px: { xs: 1.5, sm: 2.5 },
            py: 1.25,
            gap: 1,
          }}
        >
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Stack direction="row" spacing={0.8} sx={{ alignItems: 'center' }}>
              <FiberManualRecord
                sx={{ fontSize: 12, color: live ? '#50e2b2' : reviewing ? '#8eb6ff' : '#ffce75' }}
              />
              <Typography component="span" variant="body2" sx={{ fontWeight: 600 }} role="status">
                {t('mobile.media.' + label)}
              </Typography>
            </Stack>
            <Typography
              variant="caption"
              sx={{ fontVariantNumeric: 'tabular-nums', color: '#c8d6ed' }}
            >
              {focus
                ? timecode(focus.elapsedMs)
                : live && media.fps !== undefined && media.fps > 0
                  ? String(media.fps) + ' FPS'
                  : ''}
            </Typography>
          </Stack>
          <Box sx={{ position: 'relative', minHeight: 0 }}>
            <Box
              component="video"
              ref={media.video}
              autoPlay
              muted
              playsInline
              disablePictureInPicture
              disableRemotePlayback
              data-testid="task-media-video"
              sx={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                visibility: live ? 'visible' : 'hidden',
              }}
            />
            <Box
              component="img"
              ref={media.image}
              alt={t('mobile.media.frame')}
              draggable={false}
              onError={() => stop('unavailable')}
              data-testid="task-media-image"
              sx={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                display: media.hasPicture ? 'block' : 'none',
              }}
            />
            {!live && !media.hasPicture && (
              <Stack
                spacing={1.5}
                sx={{
                  height: '100%',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                  color: '#c8d6ed',
                }}
              >
                {loading ? <CircularProgress color="inherit" size={26} /> : <VideocamOffOutlined />}
                <Typography variant="body2">
                  {loading
                    ? t('common.loading')
                    : watching
                      ? t('mobile.media.wait')
                      : t('mobile.media.noImage')}
                </Typography>
              </Stack>
            )}
          </Box>
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', justifyContent: 'space-between', minHeight: 30 }}
          >
            <Typography variant="caption" sx={{ color: '#c8d6ed', flex: 1, minWidth: 0 }}>
              {watching
                ? reviewing
                  ? t('mobile.media.stillWatching')
                  : phase === 'fallback'
                    ? t('mobile.media.degraded')
                    : t('mobile.media.watching')
                : media.expiresAt
                  ? t('mobile.media.until', {
                      date: dayjs(media.expiresAt).format('YYYY-MM-DD HH:mm'),
                    })
                  : t('mobile.media.readOnly')}
            </Typography>
            {watching && reviewing && (
              <Button variant="contained" size="small" onClick={media.resume}>
                {t('mobile.media.return')}
              </Button>
            )}
          </Stack>
        </Box>
        <Stack sx={{ minWidth: 0, minHeight: 0 }}>
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', py: 1.5, px: 2 }}
          >
            <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 650 }}>
              {t('mobile.media.timeline')}
            </Typography>
            <Chip
              size="small"
              label={t('mobile.media.count', { count: events.filter(hasImage).length })}
            />
          </Stack>
          <Divider />
          <Box
            data-testid="task-media-events"
            sx={{ overflowY: 'auto', flex: 1, minHeight: 0, py: 0.5 }}
          >
            {!events.length && (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
                {loading
                  ? t('common.loading')
                  : watching
                    ? t('mobile.media.wait')
                    : t('mobile.media.empty')}
              </Typography>
            )}
            {events
              .slice()
              .reverse()
              .map((event) => {
                const click = replay && hasImage(event);
                const highlighted =
                  selected === event.seq || (!reviewing && watching && event.seq === newest);
                const warning = event.type === 'missed' || event.type === 'exception';
                const Icon =
                  event.type === 'missed'
                    ? VideocamOffOutlined
                    : event.type === 'exception'
                      ? ReportProblemOutlined
                      : event.type === 'frame'
                        ? ImageOutlined
                        : RadioButtonUnchecked;
                return (
                  <ButtonBase
                    component={click ? 'button' : 'div'}
                    key={event.seq}
                    disabled={!click}
                    onClick={click ? () => media.select(event.seq) : undefined}
                    aria-pressed={click ? selected === event.seq : undefined}
                    data-testid={'media-event-' + String(event.seq)}
                    sx={{
                      width: '100%',
                      gap: 1.25,
                      px: 2,
                      py: 1.25,
                      display: 'flex',
                      alignItems: 'center',
                      textAlign: 'left',
                      borderLeft: 3,
                      borderColor: highlighted ? 'primary.main' : 'transparent',
                      bgcolor: highlighted ? 'action.selected' : 'transparent',
                      '&:hover': { bgcolor: 'action.hover' },
                      '&.Mui-focusVisible': {
                        outline: '2px solid',
                        outlineColor: 'primary.main',
                        outlineOffset: -2,
                      },
                    }}
                  >
                    <Icon
                      sx={{
                        color: warning ? 'warning.main' : click ? 'primary.main' : 'text.secondary',
                        fontSize: 20,
                      }}
                    />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography
                        component="span"

                        variant="body2"
                        sx={{ display: 'block', fontWeight: 550, overflowWrap: 'anywhere' }}
                      >
                        {event.step}
                      </Typography>
                      <Typography
                        component="span"
                        variant="caption"
                        color={warning ? 'warning.main' : 'text.secondary'}
                      >
                        {t('mobile.media.' + event.type)}
                      </Typography>
                    </Box>
                    <Typography
                      component="span"
                      variant="caption"
                      sx={{ fontVariantNumeric: 'tabular-nums' }}
                      color="text.secondary"
                    >
                      {timecode(event.elapsedMs)}
                    </Typography>
                  </ButtonBase>
                );
              })}
          </Box>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

function TheMediaControls({ clientId, taskId, watch, replay, erase }: Identity & Access) {
  const t = useTranslation();
  const [session, setSession] = useState<Session>();
  const [notice, setNotice] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [auth] = useState(captureAuthSession);
  const pending = useRef<AbortController | null>(null);
  const current = () => isCurrentAuthSession(auth) && !document.hidden;
  const stop = useCallback((reason: Reason) => {
    setSession(undefined);
    setNotice(reason === 'closed' ? undefined : reason);
  }, []);
  useLayoutEffect(() => {
    const invalidate = () => {
      pending.current?.abort();
      setErasing(false);
      setConfirm(false);
      stop('closed');
    };
    const unsubscribe = subscribeAuthChanges(() => {
      if (!isCurrentAuthSession(auth)) invalidate();
    });
    const visibility = () => {
      if (document.hidden) invalidate();
    };
    window.addEventListener('pagehide', invalidate);
    window.addEventListener(TOTP_GATE_REQUIRED_EVENT, invalidate);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      pending.current?.abort();
      unsubscribe();
      window.removeEventListener('pagehide', invalidate);
      window.removeEventListener(TOTP_GATE_REQUIRED_EVENT, invalidate);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [auth, stop]);
  const open = (mode: Session['mode']) => {
    if (!current() || session || pending.current) return;
    setNotice(undefined);
    setSession({ mode, auth });
  };
  const eraseHistory = async () => {
    if (!current() || !erase || !confirm || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setNotice(undefined);
    setErasing(true);
    try {
      const { data } = await eraseFn({
        data: { taskId },
        ignoreAbort: true,
        errorPresentation: 'local',
        signal: controller.signal,
        timeout: 10000,
      });
      if (current() && !controller.signal.aborted)
        setNotice(data.ok && data.data === true ? 'erased' : 'eraseFailed');
    } catch {
      if (current() && !controller.signal.aborted) setNotice('eraseFailed');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setErasing(false);
    }
  };
  return (
    <Stack spacing={1} data-testid="task-media-controls">
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {watch && (
          <Button
            size="small"
            variant="outlined"
            startIcon={<LiveTv />}
            disabled={erasing}
            onClick={() => open('watch')}
          >
            {t('mobile.media.watch')}
          </Button>
        )}
        {replay && (
          <Button
            size="small"
            startIcon={<History />}
            disabled={erasing}
            onClick={() => open('replay')}
          >
            {t('mobile.media.replay')}
          </Button>
        )}
        {erase && (
          <Button
            size="small"
            color="error"
            startIcon={<DeleteOutlined />}
            disabled={erasing || notice === 'erased'}
            onClick={() => setConfirm(true)}
          >
            {erasing ? t('common.loading') : t('mobile.media.erase')}
          </Button>
        )}
      </Stack>
      {notice && (
        <Alert
          severity={
            notice === 'erased'
              ? 'success'
              : notice === 'ended' || notice === 'expired'
                ? 'info'
                : 'warning'
          }
          onClose={() => setNotice(undefined)}
        >
          {t('mobile.media.' + notice)}
        </Alert>
      )}
      {confirm && (
        <ConfirmationDialog
          destructive
          title={t('mobile.media.erase')}
          message={t('mobile.media.warning', { taskId })}
          confirmText={t('mobile.media.confirm')}
          onResult={(yes) => {
            if (yes) void eraseHistory();
          }}
          onExited={() => setConfirm(false)}
        />
      )}
      {session && (
        <TheMediaViewer
          clientId={clientId}
          taskId={taskId}
          replay={replay}
          session={session}
          stop={stop}
        />
      )}
    </Stack>
  );
}

export default function TheTaskMedia({ clientId, taskId, active }: Identity & { active: boolean }) {
  const { hasAllPermissions } = usePermission();
  const watch = active && hasAllPermissions([acl.watch]);
  const replay = hasAllPermissions([acl.replay]);
  const erase = !active && hasAllPermissions([acl.erase]);
  if (
    !hasAllPermissions([acl.read]) ||
    (!watch && !replay && !erase) ||
    !/^[a-zA-Z0-9_-]{8,100}$/.test(taskId)
  )
    return null;
  return (
    <TheMediaControls
      key={[clientId, taskId, watch, replay, erase].join('/')}
      clientId={clientId}
      taskId={taskId}
      watch={watch}
      replay={replay}
      erase={erase}
    />
  );
}
