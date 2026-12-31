import {
  Button,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { Add, Remove } from '@mui/icons-material';
import { useTranslation } from '@/hooks/useTranslation';
import {
  createInitialScenarioFormValues,
  type ScenarioFormValues,
  type ScenarioParamField,
} from './scenario-params';

interface Props {
  fields: readonly ScenarioParamField[];
  values: ScenarioFormValues;
  errors: Record<string, string>;
  disabled: boolean;
  onChange: (values: ScenarioFormValues) => void;
  prefix?: string;
}
export function ScenarioParamFieldInput({
  fields,
  values,
  errors,
  disabled,
  onChange,
  prefix = '',
}: Props) {
  const t = useTranslation();
  return (
    <Stack spacing={2}>
      {fields.map((field) => {
        const name = field.name;
        const path = prefix + name;
        const value = values[name];
        const update = (next: ScenarioFormValues[string]) => onChange({ ...values, [name]: next });
        const error = errors[path];
        const helperText = error ? t(error) : field.description;
        if (field.kind === 'rows') {
          const rows = Array.isArray(value) ? value : [];
          return (
            <Stack key={path} spacing={1}>
              <Typography variant="subtitle2">{field.label}</Typography>
              {helperText && (
                <Typography variant="caption" color={error ? 'error' : 'text.secondary'}>
                  {helperText}
                </Typography>
              )}
              {rows.map((row, index) => (
                <Paper key={index} variant="outlined" sx={{ p: 1.5, bgcolor: 'action.hover' }}>
                  <Stack spacing={1.5}>
                    <Stack
                      direction="row"
                      sx={{ justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <Typography variant="caption">
                        {field.label} {index + 1}
                      </Typography>
                      <Button
                        size="small"
                        startIcon={<Remove />}
                        disabled={
                          disabled || rows.length <= (field.required ? (field.minItems ?? 0) : 0)
                        }
                        onClick={() => update(rows.filter((_, i) => i !== index))}
                      >
                        {t('mobile.scenario.remove')}
                      </Button>
                    </Stack>
                    <ScenarioParamFieldInput
                      fields={field.children ?? []}
                      values={row}
                      errors={errors}
                      prefix={path + '.' + String(index) + '.'}
                      disabled={disabled}
                      onChange={(next) =>
                        update(rows.map((item, i) => (i === index ? next : item)))
                      }
                    />
                  </Stack>
                </Paper>
              ))}
              <Button
                size="small"
                sx={{ alignSelf: 'flex-start' }}
                startIcon={<Add />}
                disabled={disabled || rows.length >= (field.maxItems ?? 100)}
                onClick={() =>
                  update([...rows, createInitialScenarioFormValues(field.children ?? [])])
                }
              >
                {t('mobile.scenario.add')}
              </Button>
            </Stack>
          );
        }
        if (field.kind === 'boolean')
          return (
            <FormControlLabel
              key={path}
              control={
                <Switch
                  checked={value === true}
                  name={path}
                  disabled={disabled}
                  onChange={(e) => update(e.target.checked)}
                />
              }
              label={field.description ? field.label + ' · ' + field.description : field.label}
            />
          );
        const shared = {
          name: path,
          label: field.label,
          required: field.required,
          disabled,
          value: typeof value === 'string' ? value : '',
          error: Boolean(error),
          helperText,
        };
        if (field.kind === 'enum')
          return (
            <TextField
              key={path}
              {...shared}
              select
              size="small"
              onChange={(e) => update(e.target.value)}
            >
              {!field.required && <MenuItem value="">—</MenuItem>}
              {(field.enumValues ?? []).map((item, idx) => (
                <MenuItem key={idx} value={String(idx)}>
                  {String(item)}
                </MenuItem>
              ))}
            </TextField>
          );
        const multiline = field.kind === 'string-array';
        const numeric = field.kind === 'integer' || field.kind === 'number';
        return (
          <TextField
            key={path}
            {...shared}
            size="small"
            type={numeric ? 'number' : 'text'}
            slotProps={{
              htmlInput: { inputMode: field.kind === 'amount' ? 'decimal' : undefined },
            }}
            multiline={multiline}
            minRows={multiline ? 3 : undefined}
            helperText={helperText ?? (multiline ? t('mobile.scenario.arrayHint') : undefined)}
            onChange={(e) => update(e.target.value)}
          />
        );
      })}
    </Stack>
  );
}
