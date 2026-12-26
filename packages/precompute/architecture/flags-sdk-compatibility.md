# Flags SDK compatibility

[Architecture index](README.md) · [Item implementation](../src/item.ts) · [Flag types](../../flags/src/flag-types.ts) · [Tests](../src/index.test.ts)

## Why Precompute owns the Next.js plugin

A pricing page can select a billing cycle from a URL without evaluating
a flag. The first draft put route checks in `withFlags` and the Proxy wrapper
in `@flags-sdk/next`. That required a peer installation of `flags` and ran
flag file discovery for a page with no flags. It also made every Flags app
install Precompute and scan for marked routes.

Precompute now ships three entry points. Import the root for values and
rules, `/next` for Proxy, and `/next/plugin` for configuration. Next.js is
an optional peer. Keep the filesystem and Babel parser in the plugin so
that neither the core nor Proxy loads them. Keep `flags` in dev dependencies
for compatibility tests only.

Apps using both integrations wrap `withFlags(config)` in
`withPrecomputedRoutes`. The outer plugin sees the resolved config and
checks rewrites. The inner plugin still owns flag files, framework binding
and the flag manifest. See the [example](../../../tests/next-16/next.config.ts).

## The property identifies the evaluation

The declaration in [variants.ts](../../../tests/next-16/variants.ts) has four
items, two flags and one custom resolver. The property name identifies an item
within a group. The provider's flag key identifies a different thing.

| Declaration | What runs for a request | Source of possible values |
| --- | --- | --- |
| `banner` | `banner(request)` | Flag options, or both boolean values |
| `theme: item({ options, resolve })` | `resolve({ request })` | Explicit options |
| `monthly: item(discount, { evaluationContext: { cycle: 'month' } })` | The flag with the current request and monthly context | Discount flag options |
| `yearly: item(discount, { evaluationContext: { cycle: 'year' } })` | The same flag with a different context | Discount flag options |

Deduplicating by flag key or function reference would collapse the last two
decisions. Conversely, a single item can evaluate multiple flags and return one
of three display modes. That can be cheaper to enumerate than every combination
of the underlying flags. A custom item need not use a flag at all.

## Why a callable item

An earlier design required `fromFlag` and a separate import. Flags already
accept requests and expose option records. `item` returns a callable with the
same useful shape. The registry prepares each entry once, then calls it with a
Web Request. It needs neither an adapter per flag nor the Flags SDK as a
runtime or public type dependency. The SDK is a development dependency for
compatibility tests.

For custom items, `options` lists values. The helper wraps each value in
`{ value }`. Flag options are already normalized records. Only their values
enter the domain. Labels do not affect codes. The current fallback for missing
options assumes boolean if the flag type is boolean or unspecified. An
explicit non-boolean type needs options. Always declare the options for a
non-boolean result. Even if a provider allows additional values, the
[codec](codes-and-caching.md) rejects unlisted ones.

## Binding and type inference

- A bare entry must accept a request alone. For required input, use
  `item(flag, { input })` or supply a complete `evaluationContext`. These
  choices are mutually exclusive. The binding can also pass `ignoreOverrides`.
- `BoundOptions` derives the option union from the type of `flag.details`.
  The main flag function has several legacy call signatures. The details
  signature exposes the input and context types without the signed-code
  overload. The helper removes request-shaped overloads and the `request`
  field. It supplies the live request at evaluation time.
- Runtime evaluation calls the [flag function](../../flags/src/flag.ts), not
  `details` or the provider directly. This preserves normal flag behavior.
  Reading a rendered variant does not call the flag again.
- `Value` derives the domain from the option records. A custom item's literal
  list can be narrower than its resolver's return type. Keep type checks for
  rules and reads as well as runtime checks for actual values.

If the SDK changes flag overloads, normalized options or reporting, review
[its design](../../flags/DESIGN.md) and run the precompute type checks. The
packages have no runtime import edge to flag an incompatible change for you.
