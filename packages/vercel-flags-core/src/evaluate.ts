import { xxHash32 as hashInput } from 'js-xxhash';
import {
  Comparator,
  type EvaluationParams,
  type EvaluationResult,
  type experimental_ExperimentAssignment,
  type experimental_ExperimentAssignmentReason,
  OutcomeType,
  Packed,
  ResolutionReason,
  type VariantId,
} from './types';

type PathArray = (string | number)[];

const MAX_REGEX_INPUT_LENGTH = 10_000;

/**
 * Bucket space for all traffic splitting. `hashInput` (xxHash32) returns exactly
 * `2**32` distinct values, so we use `2**32` as the space and compare the raw
 * hash against boundaries in it — no modulo (which would bias low buckets), and
 * the final variant's boundary is exactly `2**32` so nothing falls through.
 */
const HASH_SPACE = 2 ** 32;

/** Denominator for promille values (rollout slots and segment `passPromille`). */
const PROMILLE_SCALE = 100_000;

/**
 * Maps the fraction `numerator / denominator` to a cut point in `[0, HASH_SPACE]`;
 * a hash is "below" the fraction iff `hash < boundaryFor(…)`. Splits, rollouts,
 * and segments all cut with this one function, so a rollout at promille `p` is
 * bit-for-bit identical to the split `{ rollFrom: PROMILLE_SCALE - p, rollTo: p }`
 * — which is what lets a flag switch between split and rollout without reassigning
 * anyone. `denominator === 0` yields `NaN`, so evaluation falls through to default.
 */
function boundaryFor(numerator: number, denominator: number): number {
  return Math.floor((numerator / denominator) * HASH_SPACE);
}

// WeakMaps keyed by datafile objects, so those objects stay pristine (no
// symbol-keyed props) and serialize cleanly across the RSC boundary; entries
// are GC'd with the datafile. Split boundaries are static per outcome, so the
// cumulative cut points are computed once and reused across evaluations.
const splitBoundariesCache = new WeakMap<object, number[]>();
const compiledRegexCache = new WeakMap<object, RegExp>();
const layerSlotsCache = new WeakMap<object, Uint8Array | null>();

/** Number of slots in a layer. Changing it moves every unit to another slot. */
const LAYER_SLOT_COUNT = 1000;

/**
 * Cumulative hash boundaries for a split, one per variant in index order.
 * Variant `i` is served for hashes in `[boundaries[i-1], boundaries[i])`.
 */
function getSplitBoundaries(outcome: { weights: number[] }): number[] {
  const cached = splitBoundariesCache.get(outcome);
  if (cached) return cached;
  const total = sum(outcome.weights);
  const boundaries: number[] = [];
  let cumulative = 0;
  for (const weight of outcome.weights) {
    cumulative += weight;
    boundaries.push(boundaryFor(cumulative, total));
  }
  splitBoundariesCache.set(outcome, boundaries);
  return boundaries;
}

function isLayerSlot(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < LAYER_SLOT_COUNT
  );
}

/**
 * Marks the slots that a slot list owns, or returns `null` when the slot list
 * is not valid. Entries can come in any order and can overlap.
 */
function parseLayerSlots(slots: unknown[]): Uint8Array | null {
  const owned = new Uint8Array(LAYER_SLOT_COUNT);
  for (const entry of slots) {
    if (isLayerSlot(entry)) {
      owned[entry] = 1;
      continue;
    }
    if (!Array.isArray(entry) || entry.length !== 2) {
      return null;
    }
    const [start, end] = entry;
    if (!isLayerSlot(start) || !isLayerSlot(end) || start > end) {
      return null;
    }
    owned.fill(1, start, end + 1);
  }
  return owned;
}

/**
 * The parsed slots of a slot list, or `null` when the slot list is not valid.
 * Each slot list is parsed once.
 */
function getLayerSlots(slots: unknown): Uint8Array | null {
  if (!Array.isArray(slots)) {
    return null;
  }
  let owned = layerSlotsCache.get(slots);
  if (owned === undefined) {
    owned = parseLayerSlots(slots);
    layerSlotsCache.set(slots, owned);
  }
  return owned;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether the experiment owns the layer slot of the unit. Layer data that is
 * missing or not valid owns no slot, so the unit is never enrolled.
 */
function ownsLayerSlot(
  layers: unknown,
  layerId: unknown,
  experimentId: string,
  unit: string,
): boolean {
  if (
    typeof layerId !== 'string' ||
    !isObject(layers) ||
    !Object.hasOwn(layers, layerId)
  ) {
    return false;
  }
  const layer = layers[layerId];
  if (!isObject(layer)) {
    return false;
  }
  const { salt, allocations } = layer;
  if (
    typeof salt !== 'number' ||
    !Number.isInteger(salt) ||
    !isObject(allocations) ||
    !Object.hasOwn(allocations, experimentId)
  ) {
    return false;
  }
  const owned = getLayerSlots(allocations[experimentId]);
  if (owned === null) {
    return false;
  }
  const slot = Math.floor(
    (hashInput(unit, salt) * LAYER_SLOT_COUNT) / HASH_SPACE,
  );
  return owned[slot] === 1;
}

/** The layer ID of an experiment, when it is a string. */
export function getExperimentLayerId(
  experiment: Packed.experimental_ExperimentDefinition,
): string | undefined {
  const layerId: unknown = experiment.layerId;
  if (typeof layerId !== 'string') {
    return undefined;
  }
  return layerId;
}

function getCompiledRegex(rhs: { pattern: string; flags: string }): RegExp {
  const cached = compiledRegexCache.get(rhs);
  if (cached) return cached;
  // Boolean predicates must not retain lastIndex across cached evaluations.
  const compiled = new RegExp(rhs.pattern, rhs.flags.replace(/[gy]/g, ''));
  compiledRegexCache.set(rhs, compiled);
  return compiled;
}

function exhaustivenessCheck(_: never): never {
  throw new Error('Exhaustiveness check failed');
}

function getProperty(obj: any, pathArray: PathArray): any {
  return pathArray.reduce((acc: any, key: string | number) => {
    if (acc && key in acc) {
      return acc[key];
    }
    return undefined; // Return undefined if the property is not found
  }, obj);
}

/**
 * Accesses the value of the given lhs on the provided entities.
 *
 * This must return unknown as we don't know what the library users will pass.
 */

function access<T>(lhs: Packed.LHS, params: EvaluationParams<T>): any {
  // we're dealing with an entity
  if (Array.isArray(lhs)) return getProperty(params.entities, lhs);

  // Code should never end up here as the segment accessor is handled
  // earlier in the matchConditions() function.
  if (lhs === Packed.AccessorType.SEGMENT)
    throw new Error('Unexpected segment');

  throw new Error('Accessor not implemented');
}

function isString(input: unknown): input is string {
  return typeof input === 'string';
}

function isNumber(input: unknown): input is number {
  return typeof input === 'number';
}

function isArray(input: unknown): input is unknown[] {
  return Array.isArray(input);
}

function lower<T>(input: T): T {
  if (typeof input === 'string') return input.toLowerCase() as T;
  if (Array.isArray(input)) return input.map(lower) as T;
  return input;
}

const IGNORE_CASE_COMPARATORS: ReadonlySet<Comparator> = new Set([
  Comparator.EQ,
  Comparator.NOT_EQ,
  Comparator.ONE_OF,
  Comparator.NOT_ONE_OF,
  Comparator.CONTAINS_ALL_OF,
  Comparator.CONTAINS_ANY_OF,
  Comparator.CONTAINS_NONE_OF,
  Comparator.STARTS_WITH,
  Comparator.NOT_STARTS_WITH,
  Comparator.ENDS_WITH,
  Comparator.NOT_ENDS_WITH,
  Comparator.CONTAINS,
  Comparator.NOT_CONTAINS,
]);

function matchTargetList<T>(
  targets: Packed.TargetList,
  params: EvaluationParams<T>,
): boolean {
  for (const kind in targets) {
    const attributes = targets[kind]!;
    for (const attribute in attributes) {
      const entity = access([kind, attribute], params);
      if (isString(entity) && attributes[attribute]!.includes(entity))
        return true;
    }
  }
  return false;
}

function matchSegment<T>(segment: Packed.Segment, params: EvaluationParams<T>) {
  if (segment.include && matchTargetList(segment.include, params)) return true;
  if (segment.exclude && matchTargetList(segment.exclude, params)) return false;
  if (!segment.rules?.length) return false;

  const firstMatchingRule = segment.rules.find((rule) =>
    matchConditions(rule.conditions, params),
  );

  if (!firstMatchingRule) return false;

  return handleSegmentOutcome(params, firstMatchingRule.outcome);
}

function matchSegmentCondition<T>(
  cmp: Comparator,
  rhs: Packed.RHS,
  params: EvaluationParams<T>,
) {
  switch (cmp) {
    case Comparator.EQ: {
      const segment = params.segments?.[rhs as string];
      if (!segment) return false;
      return matchSegment<T>(segment, params);
    }
    case Comparator.NOT_EQ: {
      const segment = params.segments?.[rhs as string];
      if (!segment) return false;
      return !matchSegment<T>(segment, params);
    }
    case Comparator.ONE_OF: {
      if (!isArray(rhs)) return false;
      const segmentIds = rhs;
      return segmentIds.some((segmentId) => {
        const segment = params.segments?.[segmentId];
        if (!segment) return false;
        return matchSegment<T>(segment, params);
      });
    }
    case Comparator.NOT_ONE_OF: {
      const segmentIds = rhs as string[];
      return segmentIds.every((segmentId) => {
        const segment = params.segments?.[segmentId];
        if (!segment) return false;
        return !matchSegment<T>(segment, params);
      });
    }
    default:
      throw new Error(`Comparator ${cmp} not implemented for segment`);
  }
}

function matchConditions<T>(
  conditions: Packed.Condition[],
  params: EvaluationParams<T>,
): boolean {
  return conditions.every((condition) => {
    const [lhsAccessor, cmpKey, rawRhs, options] = condition;
    const hasIgnoreCaseFlag =
      typeof options === 'string' && options.includes('i');
    const hasIgnoreCaseOption =
      typeof options === 'object' && options !== null && options.i === true;
    const ignoreCase =
      IGNORE_CASE_COMPARATORS.has(cmpKey) &&
      (hasIgnoreCaseFlag || hasIgnoreCaseOption);

    // ignoreCase is not applicable to segment conditions (segments are internal IDs)
    if (lhsAccessor === Packed.AccessorType.SEGMENT) {
      return rawRhs && matchSegmentCondition(cmpKey, rawRhs, params);
    }

    const lhs = ignoreCase
      ? lower(access(lhsAccessor, params))
      : access(lhsAccessor, params);
    const rhs = ignoreCase ? lower(rawRhs) : rawRhs;

    try {
      switch (cmpKey) {
        case Comparator.EQ:
          return lhs === rhs;
        case Comparator.NOT_EQ:
          return lhs !== rhs;
        case Comparator.ONE_OF:
          return isArray(rhs) && rhs.includes(lhs);
        case Comparator.NOT_ONE_OF:
          // lhs would be undefined when the value was not provided, in which
          // case we should not match the rule
          return (
            isArray(rhs) && typeof lhs !== 'undefined' && !rhs.includes(lhs)
          );
        case Comparator.CONTAINS_ALL_OF: {
          if (!Array.isArray(rhs) || !Array.isArray(lhs)) return false;

          const lhsSet = new Set(lhs.filter(isString));

          // try to use a set if the lhs is a list of strings - O(1)
          // otherwise we need to iterate over the values - O(n)
          if (lhsSet.size === lhs.length) {
            return rhs.filter(isString).every((item) => lhsSet.has(item));
          }

          // this shouldn't happen since we only allow string[] on the lhs
          return rhs.every((item) => lhs.includes(item));
        }
        case Comparator.CONTAINS_ANY_OF: {
          if (!Array.isArray(rhs) || !Array.isArray(lhs)) return false;

          const rhsSet = new Set(rhs.filter(isString));
          return lhs.some(
            rhsSet.size === rhs.length
              ? // try to use a set if the rhs is a list of strings - O(1)
                (item) => rhsSet.has(item)
              : // otherwise we need to iterate over the values - O(n)
                (item) => rhs.includes(item),
          );
        }
        case Comparator.CONTAINS_NONE_OF: {
          // if the rhs is not an array something went wrong and we should not match
          if (!Array.isArray(rhs)) return false;

          // if it's not an array it doesn't contain any of the values
          if (!Array.isArray(lhs)) return true;

          const rhsSet = new Set(rhs.filter(isString));
          return lhs.every(
            rhsSet.size === rhs.length
              ? // try to use a set if the rhs is a list of strings - O(1)
                (item) => !rhsSet.has(item)
              : // otherwise we need to iterate over the values - O(n)
                (item) => !rhs.includes(item),
          );
        }
        case Comparator.STARTS_WITH:
          return isString(lhs) && isString(rhs) && lhs.startsWith(rhs);
        case Comparator.NOT_STARTS_WITH:
          return isString(lhs) && isString(rhs) && !lhs.startsWith(rhs);
        case Comparator.ENDS_WITH:
          return isString(lhs) && isString(rhs) && lhs.endsWith(rhs);
        case Comparator.NOT_ENDS_WITH:
          return isString(lhs) && isString(rhs) && !lhs.endsWith(rhs);
        case Comparator.CONTAINS:
          return isString(lhs) && isString(rhs) && lhs.includes(rhs);
        case Comparator.NOT_CONTAINS:
          return isString(lhs) && isString(rhs) && !lhs.includes(rhs);
        case Comparator.EXISTS:
          return lhs !== undefined && lhs !== null;
        case Comparator.NOT_EXISTS:
          return lhs === undefined || lhs === null;
        case Comparator.GT:
          // NaN will return false for any comparisons
          if (lhs === null || lhs === undefined) return false;
          return (isNumber(rhs) || isString(rhs)) && lhs > rhs;
        case Comparator.GTE:
          if (lhs === null || lhs === undefined) return false;
          return (isNumber(rhs) || isString(rhs)) && lhs >= rhs;
        case Comparator.LT:
          if (lhs === null || lhs === undefined) return false;
          return (isNumber(rhs) || isString(rhs)) && lhs < rhs;
        case Comparator.LTE:
          if (lhs === null || lhs === undefined) return false;
          return (isNumber(rhs) || isString(rhs)) && lhs <= rhs;
        case Comparator.REGEX:
          if (
            isString(lhs) &&
            lhs.length <= MAX_REGEX_INPUT_LENGTH &&
            typeof rhs === 'object' &&
            !Array.isArray(rhs) &&
            rhs?.type === 'regex'
          ) {
            return getCompiledRegex(rhs).test(lhs);
          }
          return false;

        case Comparator.NOT_REGEX:
          if (
            isString(lhs) &&
            lhs.length <= MAX_REGEX_INPUT_LENGTH &&
            typeof rhs === 'object' &&
            !Array.isArray(rhs) &&
            rhs?.type === 'regex'
          ) {
            return !getCompiledRegex(rhs).test(lhs);
          }
          return false;
        case Comparator.BEFORE: {
          if (!isString(lhs) || !isString(rhs)) return false;
          const a = new Date(lhs);
          const b = new Date(rhs);
          // if any date fails to parse getTime will return NaN, which will cause
          // comparisons to fail.
          return a.getTime() < b.getTime();
        }
        case Comparator.AFTER: {
          if (!isString(lhs) || !isString(rhs)) return false;
          const a = new Date(lhs);
          const b = new Date(rhs);
          return a.getTime() > b.getTime();
        }
        default: {
          const _x: never = cmpKey; // exhaustive check
          return false;
        }
      }
    } catch (error) {
      console.error('flags: Error matching conditions', error);
      return false;
    }
  });
}

function sum(list: number[]) {
  return list.reduce((acc, n) => acc + n, 0);
}

function handleSegmentOutcome<T>(
  params: EvaluationParams<T>,
  outcome: Packed.SegmentOutcome,
) {
  // when everyone is flagged in the segment we can return true immediately
  if (outcome === 1) return true;

  switch (outcome.type) {
    case 'split': {
      const lhs = access(outcome.base, params);

      // exclude from segment if the lhs is not a string
      if (typeof lhs !== 'string') return false;

      // bypass hashing for common values and edges
      if (outcome.passPromille <= 0) return false;
      if (outcome.passPromille >= PROMILLE_SCALE) return true;

      const bucket = hashInput(lhs, params.definition.seed);
      return bucket < boundaryFor(outcome.passPromille, PROMILLE_SCALE);
    }
    default: {
      const { type } = outcome;
      exhaustivenessCheck(type);
    }
  }
}

function getVariant<T>(
  definition: Packed.FlagDefinition,
  index: number,
): { value: T; variantId: VariantId | null } {
  const { variants, variantIds } = definition;

  if (index < 0 || index >= variants.length) {
    throw new Error(
      `@vercel/flags-core: Invalid variant index ${index}, variants length is ${variants.length}`,
    );
  }

  let variantId: VariantId | null = null;
  if (variantIds && index < variantIds.length) {
    variantId = variantIds[index] ?? null;
  }

  return {
    value: variants[index] as T,
    variantId,
  };
}

type WeightedAssignment = {
  base: Packed.EntityAccessor;
  weights: number[];
  defaultVariant: Packed.VariantIndex;
};

function getWeightedVariantIndex<T>(
  params: EvaluationParams<T>,
  assignment: WeightedAssignment,
  seed: number | undefined,
): Packed.VariantIndex {
  const lhs = access(assignment.base, params);

  if (typeof lhs !== 'string') return assignment.defaultVariant;

  const bucket = hashInput(lhs, seed);
  const boundaries = getSplitBoundaries(assignment);
  for (let index = 0; index < boundaries.length; index++) {
    if (bucket < (boundaries[index] as number)) return index;
  }

  // Only reached when the weights sum to 0 (every boundary is NaN).
  return assignment.defaultVariant;
}

function experimentAssignment(
  experiment: Packed.experimental_ExperimentDefinition,
  variantId: VariantId | null,
  assignmentReason: experimental_ExperimentAssignmentReason,
): experimental_ExperimentAssignment | undefined {
  if (variantId === null) return undefined;
  const assignment: experimental_ExperimentAssignment = {
    id: experiment.id,
    variantId,
    base: experiment.base,
    rampId: experiment.rampId,
    rampPercentage: experiment.rampPercentage,
    assignmentReason,
  };
  const layerId = getExperimentLayerId(experiment);
  if (layerId !== undefined) {
    assignment.layerId = layerId;
  }
  return assignment;
}

function outcomeAssignmentReason(
  outcome: Packed.Outcome,
): experimental_ExperimentAssignmentReason {
  if (typeof outcome === 'number') return 'variant';
  switch (outcome.type) {
    case 'experiment':
      return 'experiment';
    case 'split':
      return 'split';
    case 'rollout':
      return 'rollout';
    default: {
      const { type } = outcome;
      return exhaustivenessCheck(type);
    }
  }
}

function resolveOutcome<T>(
  params: EvaluationParams<T>,
  outcome: Packed.Outcome,
): {
  value: T;
  outcomeType: OutcomeType;
  variantId: VariantId | null;
  experiment?: experimental_ExperimentAssignment;
} {
  if (typeof outcome === 'number') {
    const variant = getVariant<T>(params.definition, outcome);
    return {
      ...variant,
      outcomeType: OutcomeType.VALUE,
    };
  }
  switch (outcome.type) {
    case 'split': {
      const index = getWeightedVariantIndex(
        params,
        outcome,
        params.definition.seed,
      );
      return {
        ...getVariant<T>(params.definition, index),
        outcomeType: OutcomeType.SPLIT,
      };
    }
    case 'experiment': {
      const experiment = params.definition.experiment;
      if (!experiment) {
        throw new Error('@vercel/flags-core: Experiment not found');
      }

      const unitValue = access(experiment.base, params);
      const defaultVariant = getVariant<T>(
        params.definition,
        experiment.defaultVariant,
      );
      const assignment = (
        variant: typeof defaultVariant,
        assignmentReason: experimental_ExperimentAssignmentReason,
      ) => ({
        ...variant,
        outcomeType: OutcomeType.EXPERIMENT,
        experiment: experimentAssignment(
          experiment,
          variant.variantId,
          assignmentReason,
        ),
      });

      if (typeof unitValue !== 'string') {
        return assignment(defaultVariant, 'not-enrolled');
      }

      // In a layer, the owned slots are the ramp, so the enrollmentSeed ramp
      // check does not apply.
      if (experiment.layerId !== undefined) {
        if (
          !ownsLayerSlot(
            params.layers,
            experiment.layerId,
            experiment.id,
            unitValue,
          )
        ) {
          return assignment(defaultVariant, 'not-in-layer');
        }
      } else {
        const rampPercentage = experiment.rampPercentage ?? 100;
        const enrolled =
          rampPercentage >= 100 ||
          (rampPercentage > 0 &&
            hashInput(unitValue, experiment.enrollmentSeed) <
              boundaryFor(rampPercentage, 100));
        if (!enrolled) {
          return assignment(defaultVariant, 'not-enrolled');
        }
      }

      const index = getWeightedVariantIndex(
        params,
        experiment,
        params.definition.seed,
      );
      return assignment(getVariant<T>(params.definition, index), 'experiment');
    }
    case 'rollout': {
      const lhs = access(outcome.base, params);
      const defaultOutcome = getVariant<T>(
        params.definition,
        outcome.defaultVariant,
      );

      // serve the default variant if the lhs is not a string
      if (typeof lhs !== 'string') {
        return { ...defaultOutcome, outcomeType: OutcomeType.ROLLOUT };
      }

      // Determine active slot based on elapsed time
      const now = Date.now();
      const elapsed = now - outcome.startTimestamp;

      const rollFromVariant = getVariant<T>(
        params.definition,
        outcome.rollFromVariant,
      );

      // Before rollout starts or no slots, serve rollFromVariant
      if (elapsed < 0 || outcome.slots.length === 0) {
        return {
          ...rollFromVariant,
          outcomeType: OutcomeType.ROLLOUT,
        };
      }

      // Walk slots to find current promille.
      // Each slot's durationMs is how long that slot is served before
      // moving to the next one. Once all slots are exhausted, serve
      // finalPromille (100% to rollToVariant by default).
      let cumulativeDuration = 0;
      let currentPromille = 0;
      let exhausted = true;
      for (const [promille, durationMs] of outcome.slots) {
        currentPromille = promille;
        cumulativeDuration += durationMs;
        if (cumulativeDuration > elapsed) {
          exhausted = false;
          break;
        }
      }
      if (exhausted) currentPromille = outcome.finalPromille ?? PROMILLE_SCALE;

      // short-circuit common edges
      if (currentPromille <= 0) {
        return {
          ...rollFromVariant,
          outcomeType: OutcomeType.ROLLOUT,
        };
      }
      const rollToVariant = getVariant<T>(
        params.definition,
        outcome.rollToVariant,
      );
      if (currentPromille >= PROMILLE_SCALE) {
        return {
          ...rollToVariant,
          outcomeType: OutcomeType.ROLLOUT,
        };
      }

      const bucket = hashInput(lhs, params.definition.seed);

      // Equivalent to the split { rollFrom: PROMILLE_SCALE - p, rollTo: p }: the
      // lower-index variant takes the low buckets, matching where the split
      // places it (see boundaryFor). So rollTo holds `[0, boundary(p))` when it
      // has the lower index, otherwise rollFrom holds the low buckets.
      if (outcome.rollToVariant < outcome.rollFromVariant) {
        const rollToBoundary = boundaryFor(currentPromille, PROMILLE_SCALE);
        return {
          ...(bucket < rollToBoundary ? rollToVariant : rollFromVariant),
          outcomeType: OutcomeType.ROLLOUT,
        };
      }
      const rollFromBoundary = boundaryFor(
        PROMILLE_SCALE - currentPromille,
        PROMILLE_SCALE,
      );
      return {
        ...(bucket < rollFromBoundary ? rollFromVariant : rollToVariant),
        outcomeType: OutcomeType.ROLLOUT,
      };
    }
    default: {
      const { type } = outcome;
      exhaustivenessCheck(type);
    }
  }
}

function handleOutcome<T>(
  params: EvaluationParams<T>,
  outcome: Packed.Outcome,
  assignmentReason?: experimental_ExperimentAssignmentReason,
): {
  value: T;
  outcomeType: OutcomeType;
  variantId: VariantId | null;
  experiment?: experimental_ExperimentAssignment;
} {
  const result = resolveOutcome(params, outcome);
  const experiment = params.definition.experiment;
  if (!experiment || result.experiment) return result;

  return {
    ...result,
    experiment: experimentAssignment(
      experiment,
      result.variantId,
      assignmentReason ?? outcomeAssignmentReason(outcome),
    ),
  };
}

/**
 * Evaluates a single feature flag.
 *
 * This function should never throw for expected errors, instead it returns
 * { reason: Reason.ERROR, errorMessage: ... }.
 *
 * The function can however throw for situations which should not happen under
 * normal circumstances, for example if the environment config is not found.
 */
export function evaluate<T>(
  /**
   * The params used for the evaluation
   */
  params: EvaluationParams<T>,
  /** Tracks visited environments to detect circular reuse. */
  _visited?: Set<string>,
): EvaluationResult<T> {
  const envConfig = params.definition.environments[params.environment];

  // handle shortcut where a value is a number directly
  if (typeof envConfig === 'number') {
    return Object.assign(handleOutcome<T>(params, envConfig), {
      reason: ResolutionReason.PAUSED as const,
    }) satisfies EvaluationResult<T>;
  }

  if (!envConfig) {
    return {
      reason: ResolutionReason.ERROR,
      errorMessage: `Could not find envConfig for "${params.environment}"`,
      value: params.defaultValue,
      variantId: null,
    };
  }

  if ('reuse' in envConfig) {
    const reuseEnvConfig = params.definition.environments[envConfig.reuse];

    if (reuseEnvConfig === undefined) {
      // this is an unexpected error as this should have never been saved in
      // the first place
      throw new Error(
        `Could not find envConfig for "${envConfig.reuse}" when reusing`,
      );
    }

    const visited = _visited ?? new Set<string>();
    if (visited.has(envConfig.reuse)) {
      return {
        reason: ResolutionReason.ERROR,
        errorMessage: `Circular environment reuse detected: "${envConfig.reuse}"`,
        value: params.defaultValue,
        variantId: null,
      };
    }
    visited.add(params.environment);

    return evaluate<T>({ ...params, environment: envConfig.reuse }, visited);
  }

  if (envConfig.targets) {
    const matchedIndex = envConfig.targets.findIndex((targetList) =>
      matchTargetList(targetList, params),
    );

    if (matchedIndex > -1) {
      return Object.assign(handleOutcome<T>(params, matchedIndex, 'targeted'), {
        reason: ResolutionReason.TARGET_MATCH as const,
      }) satisfies EvaluationResult<T>;
    }
  }

  const firstMatchingRule = envConfig.rules
    ? envConfig.rules.find((rule) => matchConditions(rule.conditions, params))
    : undefined;

  if (firstMatchingRule) {
    return Object.assign(handleOutcome<T>(params, firstMatchingRule.outcome), {
      reason: ResolutionReason.RULE_MATCH as const,
    }) satisfies EvaluationResult<T>;
  }

  return Object.assign(handleOutcome<T>(params, envConfig.fallthrough), {
    reason: ResolutionReason.FALLTHROUGH as const,
  }) satisfies EvaluationResult<T>;
}

export type BulkEvaluationInput<T> = {
  definition: Packed.FlagDefinition;
  defaultValue?: T;
};

/**
 * Evaluates multiple feature flags against the same entities, segments,
 * layers, and environment.
 *
 * Reuses a single shared `EvaluationParams` object across flags so callers
 * avoid the overhead of constructing one per call (and don't need to spawn
 * parallel promises just to fan out independent sync evaluations).
 */
export function bulkEvaluate<T = unknown>(
  flags: Record<string, BulkEvaluationInput<T>>,
  shared: {
    entities?: Record<string, unknown>;
    environment: string;
    segments?: EvaluationParams<T>['segments'];
    layers?: EvaluationParams<T>['layers'];
  },
): Record<string, EvaluationResult<T>> {
  const params: EvaluationParams<T> = {
    entities: shared.entities,
    environment: shared.environment,
    segments: shared.segments,
    layers: shared.layers,
    definition: undefined as unknown as Packed.FlagDefinition,
    defaultValue: undefined,
  };

  const results: Record<string, EvaluationResult<T>> = {};
  for (const key in flags) {
    const flag = flags[key]!;
    params.definition = flag.definition;
    params.defaultValue = flag.defaultValue;
    results[key] = evaluate<T>(params);
  }
  return results;
}

function hasTargets(targets: Packed.TargetList[] | undefined): boolean {
  if (!targets) {
    return false;
  }
  return targets.some((targetList) =>
    Object.values(targetList).some((attributes) =>
      Object.values(attributes).some((values) => values.length > 0),
    ),
  );
}

/**
 * Tells if evaluating the flag in the given environment can read entities.
 *
 * Returns false when every context gets the same result: a paused flag, an
 * active flag that serves one variant without targets or rules, or a flag
 * without a config for the environment. Returns true for flags linked to an
 * experiment, because exposure reports include the entities.
 */
export function dependsOnEntities(
  definition: Packed.FlagDefinition,
  environment: string,
): boolean {
  if (definition.experiment) {
    return true;
  }

  const visited = new Set<string>();
  let envConfig = definition.environments[environment];
  while (
    envConfig !== undefined &&
    typeof envConfig === 'object' &&
    'reuse' in envConfig
  ) {
    if (visited.has(envConfig.reuse)) {
      // evaluate() returns an error for circular reuse, without entities.
      return false;
    }
    visited.add(envConfig.reuse);
    envConfig = definition.environments[envConfig.reuse];
  }

  if (envConfig === undefined || typeof envConfig === 'number') {
    return false;
  }

  return (
    hasTargets(envConfig.targets) ||
    Boolean(envConfig.rules?.length) ||
    typeof envConfig.fallthrough !== 'number'
  );
}
