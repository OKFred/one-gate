import { useEffect, useRef, useState } from 'react';
import {
  ButtonBase,
  Collapse,
  InputAdornment,
  MenuItem,
  Paper,
  Stack,
  TextField,
} from '@mui/material';
import { ExpandLess, ExpandMore, FilterList, Search } from '@mui/icons-material';
import { useTranslation } from '@/hooks/useTranslation';
import type { TreeQuery } from './tree';

interface Props {
  placeholder: string;
  onFilter: (query: TreeQuery) => void;
}

export default function TheFilter({ placeholder, onFilter }: Props) {
  const t = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState('all');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function apply(text: string, selection: string, debounce = false) {
    window.clearTimeout(timer.current);
    const query: TreeQuery = { descend: false };
    if (text) query.keyword = text;
    if (selection !== 'all') query.isEnabled = selection === 'enabled';
    if (debounce) timer.current = window.setTimeout(() => onFilter(query), 500);
    else onFilter(query);
  }

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <ButtonBase
        sx={{ width: '100%', gap: 1, justifyContent: 'flex-start' }}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <FilterList fontSize="small" />
        {t('filter.condition')}
        {expanded ? <ExpandLess sx={{ ml: 'auto' }} /> : <ExpandMore sx={{ ml: 'auto' }} />}
      </ButtonBase>
      <Collapse in={expanded} timeout="auto">
        <Stack spacing={2} sx={{ mt: 2 }}>
          <TextField
            label={t('filter.keyword')}
            placeholder={placeholder}
            value={keyword}
            onChange={({ target }) => {
              setKeyword(target.value);
              apply(target.value, status, true);
            }}
            fullWidth
            size="small"
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <Search fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
          <TextField
            select
            label={t('filter.enabledStatus')}
            value={status}
            onChange={({ target }) => {
              setStatus(target.value);
              apply(keyword, target.value);
            }}
            size="small"
            fullWidth
          >
            <MenuItem value="all">{t('filter.all')}</MenuItem>
            <MenuItem value="enabled">{t('status.enabled')}</MenuItem>
            <MenuItem value="disabled">{t('status.disabled')}</MenuItem>
          </TextField>
        </Stack>
      </Collapse>
    </Paper>
  );
}
