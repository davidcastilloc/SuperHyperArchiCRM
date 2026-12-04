import type { RegionPackId } from '@shac/kernel';
import { z } from 'zod';

export {
  getDefaultCurrencyProfile,
  REGION_DEFAULT_CURRENCIES,
} from '@shac/kernel';

export const REGION_PACK_IDS = [
  've',
  'co',
  'mx',
  'us',
  'global',
] as const satisfies readonly RegionPackId[];

export const RegionPackIdSchema = z.enum(REGION_PACK_IDS);
