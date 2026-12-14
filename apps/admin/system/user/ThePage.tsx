import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import {
  Box,
  Chip,
  FormControl,
  FormHelperText,
  InputLabel,
  MenuItem,
  OutlinedInput,
  Select,
} from '@mui/material';
import TheTreeField from '../tree/TheTreeField';
import { adminSystemUserContract } from '@hodor/contracts/resources';
import { ContractCrudPage, type CrudExtensions } from '@/components/Crud/contract';
import { useFormErrorContext } from '@/hooks/useFormError';
import { useUserInfo } from '@/hooks/useUserInfo';
import * as RegionAPI from '@/api/admin/i18n/region';
import * as LanguageAPI from '@/api/admin/i18n/language';
import * as RoleAPI from '@/api/admin/system/role';
import * as DepartmentAPI from '@/api/admin/system/department';
import {
  userOptions,
  type UserRecord,
  type LanguageOptionItem,
  type DepartmentTreeNode,
  type RegionOptionItem,
  type RoleOptionItem,
  type SelectOptionPair,
  getRegionDisplayLabel,
  roleOptions,
  regionOption,
} from './options';

interface UserRegionFieldProps {
  label: string;
  emptyLabel: string;
  value: SelectOptionPair | null;
  regions: RegionOptionItem[];
  currentLang?: string;
  disabled: boolean;
  setForm: Dispatch<SetStateAction<Partial<UserRecord>>>;
}

function UserRegionField({
  label,
  emptyLabel,
  value,
  regions,
  currentLang,
  disabled,
  setForm,
}: UserRegionFieldProps) {
  const errorContext = useFormErrorContext();
  const errorText = errorContext?.fieldErrors.regionObj;

  return (
    <FormControl fullWidth error={Boolean(errorText)}>
      <InputLabel id="user-region-label">{label}</InputLabel>
      <Select<string | number>
        labelId="user-region-label"
        value={value?.value ?? ''}
        disabled={disabled}
        input={<OutlinedInput label={label} />}
        onChange={(e) => {
          errorContext?.clearFieldError('regionObj');
          const id = Number(e.target.value);
          const regionObj = regionOption(regions.find((item) => item.id === id));
          setForm((prev) => ({ ...prev, regionObj }));
        }}
      >
        <MenuItem value="">{emptyLabel}</MenuItem>
        {regions.map((region) => (
          <MenuItem key={region.id} value={region.id}>
            {getRegionDisplayLabel(region, currentLang)}
          </MenuItem>
        ))}
      </Select>
      {errorText && <FormHelperText>{errorText}</FormHelperText>}
    </FormControl>
  );
}

interface UserLanguageFieldProps {
  label: string;
  value: string;
  languages: LanguageOptionItem[];
  disabled: boolean;
  setForm: Dispatch<SetStateAction<Partial<UserRecord>>>;
}

function UserLanguageField({ label, value, languages, disabled, setForm }: UserLanguageFieldProps) {
  const errorContext = useFormErrorContext();
  const errorText = errorContext?.fieldErrors.langCode;

  return (
    <FormControl fullWidth required error={Boolean(errorText)}>
      <InputLabel id="user-lang-label">{label}</InputLabel>
      <Select
        labelId="user-lang-label"
        value={value}
        disabled={disabled}
        input={<OutlinedInput label={label} />}
        onChange={(e) => {
          errorContext?.clearFieldError('langCode');
          setForm((prev) => ({ ...prev, langCode: String(e.target.value) }));
        }}
      >
        {languages.map((lang) => (
          <MenuItem key={lang.langCode} value={lang.langCode}>
            {lang.nativeName || lang.langCode}
          </MenuItem>
        ))}
      </Select>
      {errorText && <FormHelperText>{errorText}</FormHelperText>}
    </FormControl>
  );
}

interface UserRoleFieldProps {
  label: string;
  value: SelectOptionPair[];
  roles: RoleOptionItem[];
  disabled: boolean;
  setForm: Dispatch<SetStateAction<Partial<UserRecord>>>;
}

function UserRoleField({ label, value, roles, disabled, setForm }: UserRoleFieldProps) {
  const errorContext = useFormErrorContext();
  const errorText = errorContext?.fieldErrors.roleArr;
  const selectedIds = value.map((item) => item.value);

  return (
    <FormControl fullWidth error={Boolean(errorText)}>
      <InputLabel id="user-role-label">{label}</InputLabel>
      <Select
        labelId="user-role-label"
        multiple
        value={selectedIds}
        disabled={disabled}
        input={<OutlinedInput label={label} />}
        renderValue={(selected) => (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
            {roleOptions(roles, selected as number[]).map(({ value, label }) => (
              <Chip key={value} label={label} size="small" />
            ))}
          </Box>
        )}
        onChange={(e) => {
          errorContext?.clearFieldError('roleArr');
          const roleArr = roleOptions(roles, (e.target.value as number[]).map(Number));
          setForm((prev) => ({ ...prev, roleArr }));
        }}
      >
        {roles.map((role) => (
          <MenuItem key={role.id} value={role.id}>
            {role.name}
          </MenuItem>
        ))}
      </Select>
      {errorText && <FormHelperText>{errorText}</FormHelperText>}
    </FormControl>
  );
}

export default function ThePage() {
  const { userInfo } = useUserInfo();
  const [regions, setRegions] = useState<RegionOptionItem[]>([]);
  const [languages, setLanguages] = useState<LanguageOptionItem[]>([]);
  const [roles, setRoles] = useState<RoleOptionItem[]>([]);
  const [departmentTree, setDepartmentTree] = useState<DepartmentTreeNode[]>([]);

  useEffect(() => {
    let active = true;
    Promise.all([
      RegionAPI.listAllFn({ data: { isEnabled: true } }),
      LanguageAPI.listAllFn({ data: { isEnabled: true } }),
      RoleAPI.listAllFn({ data: {} }),
      DepartmentAPI.treeFn({ data: {} }),
    ])
      .then(([regionRes, langRes, roleRes, deptRes]) => {
        if (!active) return;
        setRegions(regionRes.data?.data ?? []);
        setLanguages(langRes.data?.data ?? []);
        setRoles(roleRes.data?.data ?? []);
        setDepartmentTree((deptRes.data?.data ?? []) as DepartmentTreeNode[]);
      })
      .catch(() => {
        // 全局拦截器处理错误
      });
    return () => {
      active = false;
    };
  }, []);

  const options = useMemo(
    () => userOptions(departmentTree, languages, regions, roles, userInfo?.langCode),
    [departmentTree, languages, regions, roles, userInfo?.langCode],
  );

  const extensions: CrudExtensions<UserRecord> = {
    customCells: options.labels,
    afterOpen: options.open,
    customFormFields: {
      departmentObj: ({ t, form, disabled, setForm }) => (
        <TheTreeField
          field="departmentObj"
          label={t('me.department')}
          rootLabel={t('department.table.topLevelDepartment')}
          selected={form.departmentObj?.value}
          text={form.departmentObj?.label}
          tree={departmentTree}
          disabled={disabled}
          onChange={(next) =>
            setForm((prev) => ({
              ...prev,
              departmentObj: next ? { value: next.id, label: next.name } : null,
            }))
          }
        />
      ),
      regionObj: (ctx) => (
        <UserRegionField
          label={ctx.t('me.region')}
          emptyLabel={ctx.t('form.select')}
          value={ctx.form.regionObj ?? null}
          regions={regions}
          currentLang={userInfo?.langCode}
          disabled={ctx.disabled}
          setForm={ctx.setForm}
        />
      ),
      langCode: (ctx) => (
        <UserLanguageField
          label={ctx.t('column.language')}
          value={ctx.form.langCode ?? ''}
          languages={languages}
          disabled={ctx.disabled}
          setForm={ctx.setForm}
        />
      ),
      roleArr: (ctx) => (
        <UserRoleField
          label={ctx.t('me.role')}
          value={ctx.form.roleArr ?? []}
          roles={roles}
          disabled={ctx.disabled}
          setForm={ctx.setForm}
        />
      ),
    },
  };

  return <ContractCrudPage contract={adminSystemUserContract} extensions={extensions} />;
}
