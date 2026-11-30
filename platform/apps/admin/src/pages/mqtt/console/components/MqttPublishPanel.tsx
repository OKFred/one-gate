import { useState } from 'react';
import {
  Box,
  Card,
  CardContent,
  Typography,
  Grid,
  TextField,
  Button,
  FormControlLabel,
  Switch,
  MenuItem,
  CircularProgress,
} from '@mui/material';
import { Send as SendIcon, Code as CodeIcon } from '@mui/icons-material';
import { useTranslation } from '@/hooks/useTranslation';
import { showSnackbar } from '@/components/Notification';
import * as MqttAPI from '@/api/admin/mqtt';

interface MqttPublishPanelProps {
  onPublished: () => void;
}

export function MqttPublishPanel({ onPublished }: MqttPublishPanelProps) {
  const t = useTranslation();

  const [topic, setTopic] = useState('');
  const [payload, setPayload] = useState(
    '{\n  "action": "run_script",\n  "script": "console.log(\'Hello MQTT!\');"\n}',
  );
  const [qos, setQos] = useState<number>(1);
  const [retain, setRetain] = useState(false);
  const [remark, setRemark] = useState('');
  const [publishing, setPublishing] = useState(false);

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(payload);
      setPayload(JSON.stringify(parsed, null, 2));
      showSnackbar({ message: t('admin.mqtt.msg.formatSuccess'), type: 'success' });
    } catch {
      showSnackbar({ message: t('admin.mqtt.msg.formatInvalid'), type: 'error' });
    }
  };

  const handlePublish = async () => {
    if (!topic.trim()) {
      showSnackbar({ message: t('admin.mqtt.msg.topicRequired'), type: 'error' });
      return;
    }
    if (!payload.trim()) {
      showSnackbar({ message: t('admin.mqtt.msg.payloadRequired'), type: 'error' });
      return;
    }

    setPublishing(true);
    try {
      await MqttAPI.publishFn({
        data: {
          topic,
          payload,
          qos: qos as 0 | 1 | 2,
          retain,
          remark,
        },
      });
      showSnackbar({ message: t('common.submitSuccess'), type: 'success' });
      onPublished();
    } catch {
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Card
      elevation={0}
      sx={{
        borderRadius: 2,
        border: 1,
        borderColor: 'divider',
        bgcolor: 'background.paper',
        height: '100%',
      }}
    >
      <CardContent sx={{ p: 3 }}>
        <Typography variant="h6" sx={{ fontWeight: 'bold', mb: 2 }}>
          {t('admin.mqtt.publish.title')}
        </Typography>

        <TextField
          fullWidth
          label={t('admin.mqtt.publish.topic')}
          placeholder={t('admin.mqtt.publish.topicPlaceholder')}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          sx={{ mb: 2 }}
        />

        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6 }}>
            <TextField
              select
              fullWidth
              label={t('admin.mqtt.publish.qos')}
              value={qos}
              onChange={(e) => setQos(Number(e.target.value))}
            >
              <MenuItem value={0}>QoS 0 (At most once)</MenuItem>
              <MenuItem value={1}>QoS 1 (At least once)</MenuItem>
              <MenuItem value={2}>QoS 2 (Exactly once)</MenuItem>
            </TextField>
          </Grid>
          <Grid size={{ xs: 6 }} sx={{ display: 'flex', alignItems: 'center' }}>
            <FormControlLabel
              control={<Switch checked={retain} onChange={(e) => setRetain(e.target.checked)} />}
              label={t('admin.mqtt.publish.retain')}
            />
          </Grid>
        </Grid>

        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            mb: 1,
          }}
        >
          <Typography variant="body2" sx={{ fontWeight: 'bold' }}>
            {t('admin.mqtt.publish.payload')}
          </Typography>
          <Button size="small" startIcon={<CodeIcon />} onClick={handleFormatJson}>
            {t('admin.mqtt.publish.formatJson')}
          </Button>
        </Box>

        <TextField
          fullWidth
          multiline
          rows={7}
          placeholder={t('admin.mqtt.publish.payloadPlaceholder')}
          value={payload}
          onChange={(e) => setPayload(e.target.value)}
          sx={{
            mb: 2,
            fontFamily: 'monospace',
            '& .MuiInputBase-input': { fontFamily: 'monospace', fontSize: 13 },
          }}
        />

        <TextField
          fullWidth
          label={t('admin.mqtt.publish.remark')}
          value={remark}
          onChange={(e) => setRemark(e.target.value)}
          sx={{ mb: 3 }}
        />

        <Button
          fullWidth
          variant="contained"
          size="large"
          startIcon={publishing ? <CircularProgress size={20} color="inherit" /> : <SendIcon />}
          onClick={handlePublish}
          disabled={publishing}
        >
          {publishing ? t('admin.mqtt.publish.submitting') : t('admin.mqtt.publish.submit')}
        </Button>
      </CardContent>
    </Card>
  );
}
