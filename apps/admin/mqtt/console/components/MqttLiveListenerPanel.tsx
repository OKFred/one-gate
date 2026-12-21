import { useState, useEffect, useRef } from 'react';
import {
  Box,
  Card,
  CardContent,
  Typography,
  TextField,
  Button,
  Chip,
  Paper,
  IconButton,
  CircularProgress,
  Stack,
  Tooltip,
} from '@mui/material';
import {
  PlayArrow as StartIcon,
  Stop as StopIcon,
  ClearAll as ClearIcon,
} from '@mui/icons-material';
import dayjs from 'dayjs';
import mqttModule from 'mqtt';
import type { IClientOptions, MqttClient } from 'mqtt';
import { useTranslation } from '@/hooks/useTranslation';
import { showSnackbar } from '@/components/Notification';
import * as MqttAPI from '@/api/admin/mqtt';
import type { LiveReceivedMessage } from '../types';

function safeGetProp(target: unknown, key: string): unknown {
  if ((typeof target !== 'object' && typeof target !== 'function') || target === null) {
    return undefined;
  }
  try {
    return (target as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function connectBrowserMqtt(brokerUrl: string, options: IClientOptions): MqttClient {
  let current: unknown = mqttModule;
  for (let depth = 0; depth < 5; depth += 1) {
    if ((typeof current !== 'object' && typeof current !== 'function') || current === null) break;
    const connectProp = safeGetProp(current, 'connect');
    if (typeof connectProp === 'function') {
      return (connectProp as (url: string, opts: IClientOptions) => MqttClient)(brokerUrl, options);
    }
    const nextDefault = safeGetProp(current, 'default');
    if (nextDefault === undefined || nextDefault === current) break;
    current = nextDefault;
  }
  throw new TypeError('Unable to resolve mqtt.connect in browser bundle');
}

export function MqttLiveListenerPanel() {
  const t = useTranslation();

  const [subTopic, setSubTopic] = useState('#');
  const [isListening, setIsListening] = useState(false);
  const [connectingSub, setConnectingSub] = useState(false);
  const [liveMessages, setLiveMessages] = useState<LiveReceivedMessage[]>([]);
  const mqttClientRef = useRef<MqttClient | null>(null);

  // 组件卸载时断开 MQTT 客户端
  useEffect(() => {
    return () => {
      if (mqttClientRef.current) {
        try {
          mqttClientRef.current.end(true);
        } catch {}
      }
    };
  }, []);

  const toggleListening = async () => {
    if (isListening) {
      if (mqttClientRef.current) {
        try {
          mqttClientRef.current.end(true);
        } catch {}
        mqttClientRef.current = null;
      }
      setIsListening(false);
      showSnackbar({ message: t('admin.mqtt.sub.stopped'), type: 'info' });
      return;
    }

    setConnectingSub(true);
    try {
      const credRes = await MqttAPI.credentialsFn();
      const creds = credRes?.data?.data;
      if (!creds || !creds.brokerUrl) {
        showSnackbar({ message: t('admin.mqtt.sub.credFailed'), type: 'error' });
        return;
      }

      // 将 raw brokerUrl 转为适合浏览器的 WSS WebSocket 地址
      let wssUrl = creds.brokerUrl;
      try {
        const parsed = new URL(
          creds.brokerUrl.replace('mqtts://', 'https://').replace('mqtt://', 'http://'),
        );
        wssUrl = `wss://${parsed.hostname}:8084/mqtt`;
      } catch {}

      const client = connectBrowserMqtt(wssUrl, {
        clientId: `${creds.clientId}_web_listener_${Math.random().toString(36).substring(2, 7)}`,
        username: creds.username || undefined,
        password: creds.password || undefined,
        clean: true,
        reconnectPeriod: 3000,
        connectTimeout: 5000,
        timerVariant: 'native',
      });

      mqttClientRef.current = client;

      client.on('connect', () => {
        setIsListening(true);
        setConnectingSub(false);
        const targetTopic = subTopic.trim() || '#';
        client.subscribe(targetTopic, (err: Error | null) => {
          if (!err) {
            showSnackbar({
              message: `${t('admin.mqtt.sub.connected')}: [${targetTopic}]`,
              type: 'success',
            });
          }
        });
      });

      client.on(
        'message',
        (incomingTopic: string, incomingBuffer: Uint8Array | Buffer, packet: { qos: number }) => {
          const msgStr = incomingBuffer.toString();
          const newMsg: LiveReceivedMessage = {
            id: `live_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            topic: incomingTopic,
            payload: msgStr,
            qos: packet.qos,
            receivedAt: Date.now(),
          };

          setLiveMessages((prev) => [newMsg, ...prev.slice(0, 49)]); // 保留最新 50 条
        },
      );

      client.on('error', () => {
        setConnectingSub(false);
      });
    } catch {
      setConnectingSub(false);
    }
  };

  return (
    <Card
      elevation={0}
      sx={{
        borderRadius: 2,
        border: 1,
        borderColor: isListening ? 'success.main' : 'divider',
        bgcolor: 'background.paper',
        height: '100%',
      }}
    >
      <CardContent sx={{ p: 3 }}>
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            mb: 2,
          }}
        >
          <Box>
            <Typography
              variant="h6"
              sx={{ fontWeight: 'bold', display: 'flex', alignItems: 'center' }}
            >
              {t('admin.mqtt.sub.title')}
              <Chip
                size="small"
                color={isListening ? 'success' : 'default'}
                label={isListening ? t('admin.mqtt.sub.listening') : t('admin.mqtt.sub.stopped')}
                sx={{ ml: 1, fontWeight: 'bold' }}
              />
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t('admin.mqtt.sub.desc')}
            </Typography>
          </Box>
        </Box>

        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          <TextField
            fullWidth
            size="small"
            disabled={isListening}
            label={t('admin.mqtt.sub.topic')}
            value={subTopic}
            onChange={(e) => setSubTopic(e.target.value)}
          />
          <Button
            variant={isListening ? 'outlined' : 'contained'}
            color={isListening ? 'error' : 'success'}
            startIcon={
              connectingSub ? (
                <CircularProgress size={18} color="inherit" />
              ) : isListening ? (
                <StopIcon />
              ) : (
                <StartIcon />
              )
            }
            onClick={toggleListening}
            disabled={connectingSub}
            sx={{ minWidth: 148, whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            {isListening ? t('admin.mqtt.sub.stop') : t('admin.mqtt.sub.start')}
          </Button>
        </Stack>

        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            mb: 1,
          }}
        >
          <Typography variant="subtitle2" color="text.secondary">
            {t('admin.mqtt.sub.receivedCount')}: {liveMessages.length} 条消息
          </Typography>
          <IconButton size="small" onClick={() => setLiveMessages([])}>
            <Tooltip title={t('admin.mqtt.sub.clear')}>
              <ClearIcon fontSize="small" />
            </Tooltip>
          </IconButton>
        </Box>

        <Box
          sx={{
            height: 340,
            overflowY: 'auto',
            border: 1,
            borderColor: 'divider',
            borderRadius: 1.5,
            p: 1.5,
            bgcolor: 'action.hover',
          }}
        >
          {liveMessages.length === 0 ? (
            <Box
              sx={{
                py: 8,
                color: 'text.secondary',
                textAlign: 'center',
              }}
            >
              <Typography variant="body2">
                {isListening
                  ? '⚡ 正在监听 MQTT Broker 消息流，等待来自云端/设备数据推送到站...'
                  : '点击“启动实时监听”按钮开启动态调试'}
              </Typography>
            </Box>
          ) : (
            <Stack spacing={1.5}>
              {liveMessages.map((msg) => (
                <Paper
                  key={msg.id}
                  elevation={0}
                  sx={{
                    p: 1.5,
                    borderLeft: 4,
                    borderColor: 'success.main',
                    bgcolor: 'background.paper',
                    borderRadius: 1,
                  }}
                >
                  <Box
                    sx={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      mb: 0.5,
                    }}
                  >
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                      <Chip
                        label="IN (接收)"
                        size="small"
                        color="success"
                        variant="outlined"
                        sx={{ height: 20, fontSize: 11 }}
                      />
                      <Typography
                        variant="subtitle2"
                        sx={{ fontWeight: 'bold', fontFamily: 'monospace' }}
                      >
                        {msg.topic}
                      </Typography>
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {dayjs(msg.receivedAt).format('HH:mm:ss')} (QoS {msg.qos})
                    </Typography>
                  </Box>

                  <Box
                    component="pre"
                    sx={{
                      m: 0,
                      p: 1,
                      borderRadius: 1,
                      bgcolor: 'grey.900',
                      color: 'common.white',
                      fontSize: 12,
                      fontFamily: 'monospace',
                      overflowX: 'auto',
                    }}
                  >
                    {msg.payload}
                  </Box>
                </Paper>
              ))}
            </Stack>
          )}
        </Box>
      </CardContent>
    </Card>
  );
}
