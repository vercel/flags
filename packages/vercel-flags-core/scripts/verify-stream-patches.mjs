// Rollout check: applies every stream patch locally and compares the result
// with /v1/datafile. Not shipped. Needs a Node with type stripping (>= 22.18):
//   FLAGS_SDK_KEY=vf_... [FLAGS_URL=...] node scripts/verify-stream-patches.mjs
import { isDeepStrictEqual } from 'node:util';
import { applyDatafilePatch } from '../src/controller/apply-patch.ts';

const key = process.env.FLAGS_SDK_KEY;
const host = process.env.FLAGS_URL ?? 'https://flags.vercel.com';
if (!key) {
  console.error('FLAGS_SDK_KEY is required');
  process.exit(2);
}
const headers = { Authorization: `Bearer ${key}` };
const res = await fetch(`${host}/v1/stream`, {
  headers: { ...headers, 'x-vercel-flags-accept-patch': '1' },
});
if (!res.ok || !res.body) {
  console.error(`stream failed: ${res.status}`);
  process.exit(2);
}

let held;
let buffer = '';
for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
  buffer += chunk;
  const lines = buffer.split('\n');
  buffer = lines.pop();
  for (const line of lines.filter(Boolean)) {
    const message = JSON.parse(line);
    if (message.type === 'datafile') {
      held = message.data;
    } else if (
      message.type === 'patch' &&
      held?.revision === message.baseRevision
    ) {
      held = applyDatafilePatch(held, message);
      const full = await (
        await fetch(`${host}/v1/datafile`, { headers })
      ).json();
      if (full.revision !== held.revision) {
        console.log(
          `SKIP revision ${held.revision}: /v1/datafile is at ${full.revision}`,
        );
      } else if (isDeepStrictEqual(full, held)) {
        console.log(`OK revision ${held.revision}`);
      } else {
        console.error(`MISMATCH revision ${held.revision}`);
        process.exit(1);
      }
    } else if (message.type === 'patch') {
      console.log(
        `SKIP patch for base ${message.baseRevision}: no matching datafile held`,
      );
    }
  }
}
