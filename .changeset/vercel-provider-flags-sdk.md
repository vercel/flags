---
'@vercel/flags-core': minor
---

`VercelProvider` supports the Flags SDK as `vercelAdapter` does: it has `config: { reportValue: false }`, because the client reports each evaluation itself, and `experimental_reportOverride`, which gives a value of the override cookie of the Flags SDK to the client, with the evaluation context as the entities.
