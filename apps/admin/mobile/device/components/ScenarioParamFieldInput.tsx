import { FormControlLabel, MenuItem, Switch, TextField } from '@mui/material';
import { useTranslation } from '@/hooks/useTranslation';
import type { ScenarioFormValues, ScenarioParamField } from './scenario-params';

export function ScenarioParamFieldInput({
  field,
  values,
  errorKey,
  disabled,
  onChangeValue,
}: {
  field: ScenarioParamField;
  values: ScenarioFormValues;
  errorKey: string | undefined;
  disabled: boolean;
  onChangeValue: (name: string, nextValue: string | boolean) => void;
}) {
  const t = useTranslation();
  const helperText = errorKey ? t(errorKey) : field.description;

  if (field.kind === 'boolean') {
    return (
      <FormControlLabel
        control={
          <Switch
            checked={values[field.name] === true}
            disabled={disabled}
            onChange={(event) => onChangeValue(field.name, event.target.checked)}
          />
        }
        label={field.description ? `${field.label} (${field.description})` : field.label}
      />
    );
  }

  if (field.kind === 'enum') {
    return (
      <TextField
        select
        size="small"
        label={field.label}
        required={field.required}
        disabled={disabled}
        value={typeof values[field.name] === 'string' ? values[field.name] : ''}
        error={Boolean(errorKey)}
        helperText={helperText}
        onChange={(event) => onChangeValue(field.name, event.target.value)}
      >
        {!field.required && <MenuItem value="">—</MenuItem>}
        {(field.enumValues ?? []).map((item, idx) => (
          <MenuItem key={`${field.name}-${String(idx)}`} value={String(idx)}>
            {String(item)}
          </MenuItem>
        ))}
      </TextField>
    );
  }

  const multiline = field.kind === 'string-array' || field.kind === 'json';
  const fallbackHint =
    field.kind === 'string-array'
      ? t('mobile.scenario.arrayHint')
      : field.kind === 'json'
        ? t('mobile.scenario.jsonFieldHint')
        : undefined;

  return (
    <TextField
      size="small"
      label={field.label}
      required={field.required}
      disabled={disabled}
      type={field.kind === 'integer' || field.kind === 'number' ? 'number' : 'text'}
      multiline={multiline}
      minRows={multiline ? 3 : undefined}
      value={typeof values[field.name] === 'string' ? values[field.name] : ''}
      error={Boolean(errorKey)}
      helperText={helperText ?? fallbackHint}
      onChange={(event) => onChangeValue(field.name, event.target.value)}
    />
  );
}
