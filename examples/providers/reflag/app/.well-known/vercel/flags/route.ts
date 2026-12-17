import { getProviderData as getReflagProviderData } from '@flags-sdk/reflag';
import {
  createFlagsDiscoveryEndpoint,
  getProviderData,
  mergeProviderData,
} from 'flags';
import * as flags from '../../../../flags';

export const GET = createFlagsDiscoveryEndpoint(() =>
  mergeProviderData([getProviderData(flags), getReflagProviderData()]),
);
