import { createHandle } from '@flags-sdk/sveltekit';
import * as flags from '$lib/example.flags';

export const handle = createHandle({ flags });
