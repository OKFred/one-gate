import type {
  ActionColor,
  CardFieldUiSpec,
  ConditionSpec,
  CrudActionSpec,
  CrudApiSpec as CoreCrudApiSpec,
  CrudFieldSpec,
  CrudFiltersSpec as CoreCrudFiltersSpec,
  CrudOperationStage,
  CrudOperationsSpec,
  CrudPermissionsSpec,
  CrudResourceContract as CoreCrudResourceContract,
  DetailFieldUiSpec,
  DynamicSubFormSpec,
  FieldPreset,
  FieldScopeMembership,
  FilterFieldSpec,
  FilterFieldUiSpec,
  FilterTransformType,
  FormFieldUiSpec,
  FormGridSpan,
  FormWidgetType,
  JsonPrimitive,
  JsonSchemaProperty,
  JsonValue,
  OptionItemSpec,
  OptionsSourceSpec,
  RangeColorSpec,
  ResolvedSoftDeleteSpec,
  SemanticColor,
  TableCellRendererType,
  TableColUiSpec,
  ValueTransformType,
} from '@this-time-tech/contracts-core';
import { defineContract } from '@this-time-tech/contracts-core';

export {
  defineContract,
  type ActionColor,
  type CardFieldUiSpec,
  type ConditionSpec,
  type CrudActionSpec,
  type CrudFieldSpec,
  type CrudOperationStage,
  type CrudOperationsSpec,
  type CrudPermissionsSpec,
  type DetailFieldUiSpec,
  type DynamicSubFormSpec,
  type FieldPreset,
  type FieldScopeMembership,
  type FilterFieldSpec,
  type FilterFieldUiSpec,
  type FilterTransformType,
  type FormFieldUiSpec,
  type FormGridSpan,
  type FormWidgetType,
  type JsonPrimitive,
  type JsonSchemaProperty,
  type JsonValue,
  type OptionItemSpec,
  type OptionsSourceSpec,
  type RangeColorSpec,
  type ResolvedSoftDeleteSpec,
  type SemanticColor,
  type TableCellRendererType,
  type TableColUiSpec,
  type ValueTransformType,
};

export type AppScope = 'admin' | 'enterprise' | 'personal';
export type MuiColor = SemanticColor;

export interface DetailDialogItemSpec {
  readonly field: string;
  readonly labelKey?: string;
  readonly renderer?:
    'text' | 'datetime' | 'booleanChip' | 'enumChip' | 'jsonPre' | 'alert' | 'codePre';
  readonly severity?: 'error' | 'warning' | 'info' | 'success';
  readonly format?: string;
  readonly fallback?: string;
  readonly fallbackKey?: string;
  readonly trueLabelKey?: string;
  readonly falseLabelKey?: string;
  readonly trueColor?: MuiColor;
  readonly falseColor?: MuiColor;
  readonly options?: Readonly<Record<string, OptionItemSpec>>;
  readonly visibleWhen?: ConditionSpec;
}

export interface DetailDialogSectionSpec {
  readonly titleKey?: string;
  readonly icon?: string;
  readonly visibleWhen?: ConditionSpec;
  readonly items: readonly DetailDialogItemSpec[];
}

export interface DetailDialogSpec {
  readonly maxWidth?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  readonly titleKey?: string;
  readonly titleIcon?: string;
  readonly fetchUrl?: string;
  readonly fetchPayloadMap?: Readonly<Record<string, JsonPrimitive>>;
  readonly sections?: readonly DetailDialogSectionSpec[];
}

export interface SoftDeleteContractSpec {
  readonly resourceType: string;
  readonly displayNameField: string;
  readonly expectedUpdateTimeField?: string;
  readonly confirmMessageKey: string;
  readonly deletePath?: string;
  readonly getPath?: string;
  readonly recycleBinPermissions?: readonly string[];
  readonly verifyReadPermissions?: readonly string[];
  readonly retryableErrorCodes?: readonly string[];
  readonly stateChangedErrorCodes?: readonly string[];
}

export interface CrudApiSpec extends Omit<CoreCrudApiSpec, 'summaries'> {
  readonly summaries?: {
    readonly list?: string;
    readonly listAll?: string;
    readonly get?: string;
    readonly add?: string;
    readonly update?: string;
    readonly delete?: string;
    readonly deleteWithUndo?: string;
  };
}

export interface CrudFiltersSpec extends Omit<CoreCrudFiltersSpec, 'keyword'> {
  readonly keyword?: {
    readonly enabled?: boolean;
    readonly fieldName?: string;
    readonly labelKey?: string;
    readonly placeholderKey?: string;
    readonly debounceMs?: number;
    readonly searchIcon?: boolean;
    readonly transform?: 'trim' | 'emptyToUndefined';
  };
}

export interface CrudResourceContract extends Omit<
  CoreCrudResourceContract,
  'version' | 'app' | 'api' | 'filters' | 'softDelete' | 'detailDialog'
> {
  readonly version: 1;
  readonly app?: AppScope;
  readonly api?: CrudApiSpec;
  readonly filters?: CrudFiltersSpec;
  readonly softDelete?: SoftDeleteContractSpec;
  readonly detailDialog?: DetailDialogSpec;
}
