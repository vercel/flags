# Constraint solver

[Architecture index](README.md) · [Solver implementation](../src/constraints.ts) · [Tests](../src/constraints.test.ts) · [Example definitions](../../../tests/next-16/variants.ts)

## Model decisions as finite values

Each named item in each group is a variable. Its domain is the set of option
indexes. An assignment maps prepared variables to indexes. Two bindings of
one flag are distinct variables. Their relationship cannot be inferred from
the flag or provider. The app has to declare it.

A callback that filters the full Cartesian product would still visit every
combination. It would also be hard to tell whether a partial assignment
can be discarded. The registry compiles three declarative forms instead.
They are data, so the same checks work during generation, resolution and
decoding. No general solver dependency is needed.

| Rule | Meaning | When a partial assignment can be rejected |
| --- | --- | --- |
| `forbid` | The named values cannot all coexist. | Every named value is known and matches. |
| `when` + `requires` | If all conditions hold, every requirement must hold. | All conditions match and a known requirement conflicts. |
| `allowed` | At least one listed row must hold. | No row agrees with all known values it mentions. |

A pattern is a conjunction. `matches` requires the entire pattern to be known.
`compatible` only checks for contradictions. Confusing these would prune valid
branches. An implication is one-way: monthly requiring a banner does not make
a banner require monthly. Every allowed row must name the same set of items.
An allowed table is useful when several outputs follow one campaign decision.

## Scope and validation

`Constraint<D>` gets its keys and values from the definitions. `NoInfer`
keeps a bad rule from widening the definitions to fit. Compilation also checks
names, option membership and rule shape at runtime. TypeScript alone cannot
prove that a provider's broad string type matches its declared options.

A rule is active only if **every group it mentions** participates in the
current path. This is different from an unassigned item in an active rule.
For example, pricing cannot restrict a root-only page. When generating pricing,
the same rule is active and the inherited root values are fixed.

## Search and cost

1. Check all active rules against the inherited assignment. A parent-only
   conflict must fail even if no new variable touches that rule.
2. Try each option of each unassigned variable. Check only rules that mention
   that variable. Stop the branch if any variable has no candidates.
3. Choose the variable with the fewest remaining options. Assign each candidate
   in turn, recurse and remove the temporary assignment on return.
4. Emit complete solutions in the registry's item order when encoding. Search
   order must not change the meaning of a code.

This is backtracking with forward checking. It can discard a large invalid
subtree. It still has exponential output when most combinations are legal.
The generator collects all emitted results. The test with 30 booleans and
one feasible solution demonstrates pruning, not cheap generation of a billion
pages.

## Worked example

The fixture has two booleans for discounts. Monthly requires a banner.
Dark theme excludes yearly. The two discounts cannot both be true.

| Banner | Theme | Possible discounts | Children |
| --- | --- | --- | ---: |
| Off | Light | None, yearly | 2 |
| Off | Dark | None | 1 |
| On | Light | None, monthly, yearly | 3 |
| On | Dark | None, monthly | 2 |

That gives eight pages out of sixteen. Nested generation and joint generation
should give the same set when every parent has a child. See
[the zero-child case](generate-static-params.md) for the exception.

At request time the registry validates the actual assignment. It never
searches for a nearby solution or changes a flag value. A violation throws
`ConstraintViolationError` before the rewrite. The error identifies the
one-based rule number and participating groups. Check the resolver inputs
and the declared rule together. A build filter cannot repair this error.
