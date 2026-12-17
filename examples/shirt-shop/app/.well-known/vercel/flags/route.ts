import { createFlagsDiscoveryEndpoint, getProviderData } from 'flags';
import * as flags from '../../../../flags';

export const GET = createFlagsDiscoveryEndpoint(() => {
  const providerData = getProviderData(flags);
  return providerData;
}) as any;
