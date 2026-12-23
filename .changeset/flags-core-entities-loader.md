---
'@vercel/flags-core': minor
---

`evaluate()` and `bulkEvaluate()` accept a function that loads the entities. The client calls it only when a flag's definition can read entities, so paused flags, flags that serve one variant without targets or rules, and flags that are not defined skip expensive entity reads.

```ts
const result = await client.evaluate('new-checkout', false, async () => ({
  team: await getTeam(teamId),
}));
```
