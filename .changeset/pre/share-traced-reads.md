---
'flags': patch
'@vercel/flags-core': patch
---

Share provider calls during concurrent flag evaluation with OpenTelemetry enabled. Keep a span and evaluation log for each flag. Reduce promises for cached datafile reads and schedule one usage flush per bulk evaluation.
