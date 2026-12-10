---
'@flags-sdk/posthog': patch
---

Keep `false`, `0` and empty-string flag payloads in the PostHog adapter instead of treating them as absent and falling back to the flag's `defaultValue`.
