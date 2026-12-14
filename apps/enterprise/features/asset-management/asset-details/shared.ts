import type { AssetRow } from '../AssetPage';

export type DetailProps = {
  asset: AssetRow;
  canEdit: boolean;
  changed: () => Promise<void>;
};

export const measurementFields = [
  'sourceSystem',
  'collectorId',
  'deviceId',
  'metric',
  'channel',
] as const;
