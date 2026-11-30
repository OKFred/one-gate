import { useState } from 'react';
import { Box, Typography, Grid } from '@mui/material';
import { CloudQueue as MqttIcon } from '@mui/icons-material';
import { useTranslation } from '@/hooks/useTranslation';
import { MqttPublishPanel } from './components/MqttPublishPanel';
import { MqttLiveListenerPanel } from './components/MqttLiveListenerPanel';
import { MqttHistoryLogPanel } from './components/MqttHistoryLogPanel';

export type { MqttLogRow, LiveReceivedMessage } from './types';

export default function MqttConsolePage() {
  const t = useTranslation();
  const [refreshVersion, setRefreshVersion] = useState(0);

  return (
    <Box sx={{ p: 3, maxWidth: 1400, margin: '0 auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 3 }}>
        <MqttIcon sx={{ fontSize: 36, color: 'primary.main', mr: 1.5 }} />
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 'bold' }}>
            {t('sidebar.menu.mqtt.console')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('admin.mqtt.desc')}
          </Typography>
        </Box>
      </Box>

      <Grid container spacing={3}>
        <Grid size={{ xs: 12, md: 6 }}>
          <MqttPublishPanel onPublished={() => setRefreshVersion((value) => value + 1)} />
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <MqttLiveListenerPanel />
        </Grid>
      </Grid>

      <MqttHistoryLogPanel refreshVersion={refreshVersion} />
    </Box>
  );
}
