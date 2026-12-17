# @flags-sdk/next

Install `flags` and `@flags-sdk/next` in your application.

Wrap the configuration in `next.config.ts` with `withFlags`.

```ts
import { withFlags } from '@flags-sdk/next/plugin';

export default withFlags({});
```

Import `flag` and the other SDK functions from `flags`. Keep your existing flag declarations and request handling.
