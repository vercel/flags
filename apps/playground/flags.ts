import { vercelAdapter } from '@flags-sdk/vercel';
import { flag } from 'flags';

export const jsonFlag = flag({
  key: 'json-flag',
  adapter: vercelAdapter,
});
