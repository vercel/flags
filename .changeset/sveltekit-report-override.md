---
'flags': patch
---

`flags/sveltekit` now calls the `experimental_reportOverride` adapter hook when a flag value comes from the `vercel-flag-overrides` cookie, as `flags/next` does. Before, an adapter never learned about overridden evaluations in SvelteKit.
