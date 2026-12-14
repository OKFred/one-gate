import { useState, useEffect, memo } from 'react';
import {
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Box,
  Typography,
  type SelectChangeEvent,
} from '@mui/material';
import * as MailTemplateAPI from '@/api/admin/mail/template';
import type { ListAllMailTemplateRes } from '@/api/admin/mail/type';
import type { Props } from '../ThePage';
import { useTranslation } from '@/hooks/useTranslation';
import { showSnackbar } from '@/components/Notification';

interface TheTemplateSelectProps extends Props {
  value: string;
  onTemplateChange: (templateId: number | undefined, subject: string, html: string) => void;
}

const TheTemplateSelect = memo<TheTemplateSelectProps>(({ value, onTemplateChange }) => {
  const t = useTranslation();
  const [templates, setTemplates] = useState<NonNullable<ListAllMailTemplateRes>>([]);
  const [loading, setLoading] = useState(false);

  // 获取邮件模板列表
  useEffect(() => {
    const fetchTemplates = async () => {
      setLoading(true);
      try {
        const res = await MailTemplateAPI.listAllFn({
          data: { isEnabled: true },
        });
        if (res.data?.data) {
          setTemplates(res.data.data);
        }
      } finally {
        setLoading(false);
      }
    };
    fetchTemplates();
  }, []);

  const handleTemplateSelect = (event: SelectChangeEvent<string>) => {
    const selectedTemplateId = Number(event.target.value);
    const selectedTemplate = templates.find((template) => template.id === selectedTemplateId);

    if (selectedTemplate) {
      const templateSubject = selectedTemplate.title || '';
      const templateHtml = selectedTemplate.content || '';
      onTemplateChange(selectedTemplateId, templateSubject, templateHtml);
      showSnackbar({ type: 'success', message: t('send.dialog.contentLoaded') });
    } else {
      // 清除模板选择时，也清除内容
      onTemplateChange(undefined, '', '');
    }
  };

  return (
    <Box>
      <FormControl fullWidth size="small">
        <InputLabel id="template-select-label">{t('form.select')}</InputLabel>
        <Select
          labelId="template-select-label"
          id="template-select"
          value={value}
          label={t('form.select')}
          onChange={handleTemplateSelect}
          disabled={loading}
        >
          <MenuItem value="none">
            <Typography variant="body2" color="text.secondary">
              {t('send.noTemplate')}
            </Typography>
          </MenuItem>
          {templates.map((template) => (
            <MenuItem key={template.id} value={template.id?.toString() || ''}>
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  {template.title || template.name}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {t('send.templateName')}: {template.name}
                  {template.category && ` | ${t('send.category')}: ${template.category}`}
                </Typography>
              </Box>
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Box>
  );
});

export default TheTemplateSelect;
