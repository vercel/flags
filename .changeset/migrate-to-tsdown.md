---
'@flags-sdk/flagsmith': patch
'@flags-sdk/global-config': patch
'@flags-sdk/growthbook': patch
'@flags-sdk/hypertune': patch
'@flags-sdk/launchdarkly': patch
'@flags-sdk/openfeature': patch
'@flags-sdk/optimizely': patch
'@flags-sdk/posthog': patch
'@flags-sdk/reflag': patch
'@flags-sdk/split': patch
'@flags-sdk/statsig': patch
'@flags-sdk/vercel': patch
'@vercel/flags-core': patch
'@vercel/prepare-flags-definitions': patch
'flags': patch
---

Build with tsdown instead of tsup so CJS sourcemaps use relative paths.
