# Coding Style

- Always use curly braces for `if`, `else`, loop, and other control-flow bodies in newly added code, including single-statement bodies. Do not refactor existing code solely to add braces.
- Avoid nested ternary expressions. Prefer explicit conditionals or small helper functions so each branch is easy to follow.

# Precompute

For work on `@flags-sdk/precompute`, `withPrecomputed`, or `[=group]` routes, start with the [precompute architecture index](packages/precompute/architecture/README.md). It links the decisions, examples, tests, and open questions for each part of the implementation.
