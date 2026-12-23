import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bulkEvaluate, evaluate } from './evaluate';
import {
  Comparator,
  type EvaluationParams,
  type EvaluationResult,
  OutcomeType,
  type Packed,
  ResolutionReason,
} from './types';

describe('evaluate', () => {
  it('should evaluate active flags', () => {
    expect(
      evaluate({
        definition: {
          environments: {
            production: { fallthrough: 1 },
          },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'production',
        entities: {},
      }),
    ).toEqual({
      value: true,
      variantId: null,
      reason: ResolutionReason.FALLTHROUGH,
      outcomeType: OutcomeType.VALUE,
    });
  });

  it('should evaluate paused flags', () => {
    expect(
      evaluate({
        definition: {
          environments: { production: 1 },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'production',
        entities: {},
      }),
    ).toEqual({
      value: true,
      variantId: null,
      reason: ResolutionReason.PAUSED,
      outcomeType: OutcomeType.VALUE,
    });
  });

  describe('when there is an error', () => {
    it('should fall back to the defaultValue', () => {
      expect(
        evaluate({
          defaultValue: true,
          definition: {
            environments: { production: 0 },
            variants: [false, true],
          } satisfies Packed.FlagDefinition,
          environment: 'this-env-does-not-exist-and-will-cause-an-error',
          entities: {},
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.ERROR,
        errorMessage:
          'Could not find envConfig for "this-env-does-not-exist-and-will-cause-an-error"',
      });
    });
  });

  it('should evaluate with an entity', () => {
    expect(
      evaluate({
        definition: {
          environments: {
            production: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: 1,
                },
              ],
              fallthrough: 0,
            },
          },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'production',
        entities: { user: { name: 'Joe' } },
      }),
    ).toEqual({
      value: true,
      variantId: null,
      reason: ResolutionReason.RULE_MATCH,
      outcomeType: OutcomeType.VALUE,
    });
  });

  it('should not fail on partial entities', () => {
    expect(
      evaluate({
        definition: {
          environments: {
            production: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: 1,
                },
              ],
              fallthrough: 0,
            },
          },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'production',
        entities: { user: {} },
      }),
    ).toEqual({
      value: false,
      variantId: null,
      reason: ResolutionReason.FALLTHROUGH,
      outcomeType: OutcomeType.VALUE,
    });

    expect(
      evaluate({
        definition: {
          environments: {
            production: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: 1,
                },
              ],
              fallthrough: 0,
            },
          },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'production',
        entities: {},
      }),
    ).toEqual({
      value: false,
      variantId: null,
      reason: ResolutionReason.FALLTHROUGH,
      outcomeType: OutcomeType.VALUE,
    });
  });

  it('should respect an index outcome', () => {
    expect(
      evaluate({
        definition: {
          environments: {
            production: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: 1,
                },
              ],
              fallthrough: 0,
            },
          },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'production',
        entities: { user: { name: 'Joe' } },
      }),
    ).toEqual({
      value: true,
      variantId: null,
      reason: ResolutionReason.RULE_MATCH,
      outcomeType: OutcomeType.VALUE,
    });
  });

  it('should respect a collapsed envConfig', () => {
    expect(
      evaluate({
        definition: {
          environments: { production: 0 },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'production',
      }),
    ).toEqual({
      value: false,
      variantId: null,
      reason: ResolutionReason.PAUSED,
      outcomeType: OutcomeType.VALUE,
    });
  });

  it('should respect a different environment', () => {
    expect(
      evaluate({
        definition: {
          environments: { production: 0, preview: 1 },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'preview',
      }),
    ).toEqual({
      value: true,
      variantId: null,
      reason: ResolutionReason.PAUSED,
      outcomeType: OutcomeType.VALUE,
    });
  });

  it('should reuse an active environment', () => {
    expect(
      evaluate({
        definition: {
          environments: {
            production: {
              rules: [
                {
                  conditions: [['segment', Comparator.EQ, 'segment1']],
                  outcome: 1,
                },
              ],
              fallthrough: 0,
            },
            preview: { reuse: 'production' },
          },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'preview',
        entities: { user: { name: 'Joe' } },
        segments: {
          segment1: {
            rules: [
              {
                conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                outcome: 1,
              },
            ],
          },
        },
      }),
    ).toEqual({
      value: true,
      variantId: null,
      reason: ResolutionReason.RULE_MATCH,
      outcomeType: OutcomeType.VALUE,
    });
  });

  it('should reuse a paused environment', () => {
    expect(
      evaluate({
        definition: {
          environments: {
            production: 0,
            preview: { reuse: 'production' },
          },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'preview',
        entities: { user: { name: 'Joe' } },
        segments: {},
      }),
    ).toEqual({
      value: false,
      variantId: null,
      reason: ResolutionReason.PAUSED,
      outcomeType: OutcomeType.VALUE,
    });
  });

  describe('targets', () => {
    it('should respect targeting', () => {
      expect(
        evaluate({
          definition: {
            environments: {
              production: {
                targets: [{}, { user: { name: ['Joe'] } }],
                fallthrough: 0,
              },
            },
            variants: [false, true],
          } satisfies Packed.FlagDefinition,
          environment: 'production',
          entities: { user: { name: 'Joe' } },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.TARGET_MATCH,
        outcomeType: OutcomeType.VALUE,
      });
    });
  });

  describe('segments', () => {
    const definition: Packed.FlagDefinition = {
      environments: {
        production: {
          rules: [
            {
              conditions: [['segment', Comparator.ONE_OF, ['segment1']]],
              outcome: 1,
            },
          ],
          fallthrough: 0,
        },
      },
      variants: [false, true],
    };

    it('should respect single segment', () => {
      expect(
        evaluate({
          definition: {
            environments: {
              production: {
                rules: [
                  {
                    conditions: [['segment', Comparator.EQ, 'segment1']],
                    outcome: 1,
                  },
                ],
                fallthrough: 0,
              },
            },
            variants: [false, true],
          } satisfies Packed.FlagDefinition,
          environment: 'production',
          entities: { user: { name: 'Joe' } },
          segments: {
            segment1: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: 1,
                },
              ],
            },
          },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('should not match when there are no conditions', () => {
      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { id: 'uid1' } },
          segments: {
            segment1: { rules: [], include: {}, exclude: {} },
          },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('should respect segment conditions', () => {
      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { name: 'Joe' } },
          segments: {
            segment1: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: 1,
                },
              ],
            },
          },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      });

      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { name: 'Jim' } },
          segments: {
            segment1: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: 1,
                },
              ],
            },
          },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('should respect segment inclusion', () => {
      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { id: 'uid1' } },
          segments: {
            segment1: {
              include: { user: { id: ['uid1'] } },
            },
          },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('should respect segment exclusion', () => {
      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { id: 'uid1' } },
          segments: {
            segment1: {
              rules: [
                {
                  conditions: [[['user', 'id'], Comparator.EQ, 'uid1']],
                  outcome: 1,
                },
              ],
              exclude: { user: { id: ['uid1'] } },
            },
          },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });

      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { name: 'Jim' } },
          segments: {
            segment1: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: 1,
                },
              ],
            },
          },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('should let inclusion win over exclusion  ', () => {
      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { id: 'uid1' } },
          segments: {
            segment1: {
              include: { user: { id: ['uid1'] } },
              exclude: { user: { id: ['uid1'] } },
            },
          },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('should respect segment splits', () => {
      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { name: 'Joe' } },
          segments: {
            segment1: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: {
                    type: 'split',
                    base: ['user', 'name'],
                    passPromille: 100_000,
                  },
                },
              ],
            },
          },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      });

      expect(
        evaluate({
          definition,
          environment: 'production',
          entities: { user: { name: 'Joe' } },
          segments: {
            segment1: {
              rules: [
                {
                  conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                  outcome: {
                    type: 'split',
                    base: ['user', 'name'],
                    passPromille: 0,
                  },
                },
              ],
            },
          },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('should split roughly equally on a 50/50 split', () => {
      const results: EvaluationResult<boolean>[] = [];

      for (let i = 0; i < 10_000; i++) {
        results.push(
          evaluate({
            definition,
            environment: 'production',
            entities: { user: { name: `name${i}` } },
            segments: {
              segment1: {
                rules: [
                  {
                    conditions: [[['user', 'name'], Comparator.EQ, `name${i}`]],
                    outcome: {
                      type: 'split',
                      base: ['user', 'name'],
                      passPromille: 50_000,
                    },
                  },
                ],
              },
            },
          }),
        );
      }

      const trueCount = results.filter((r) => r.value).length;
      const falseCount = results.filter((r) => !r.value).length;

      // both should be close to 5000 (50% of 10k)
      expect(trueCount).toBe(5023);
      expect(falseCount).toBe(4977);
    });

    it('should split roughly equally on a 50/50 split', () => {
      const results: EvaluationResult<boolean>[] = [];

      for (let i = 0; i < 10_000; i++) {
        results.push(
          evaluate({
            definition,
            environment: 'production',
            entities: { user: { name: `name${i}` } },
            segments: {
              segment1: {
                rules: [
                  {
                    conditions: [[['user', 'name'], Comparator.EQ, `name${i}`]],
                    outcome: {
                      type: 'split',
                      base: ['user', 'name'],
                      passPromille: 1_000, // pass 1%
                    },
                  },
                ],
              },
            },
          }),
        );
      }

      const trueCount = results.filter((r) => r.value).length;
      const falseCount = results.filter((r) => !r.value).length;

      // should be close to 100 (1% of 10k)
      expect(trueCount).toBe(118);
      expect(falseCount).toBe(9882);
    });

    it('should split roughly equally on a 50/50 split', () => {
      const results: EvaluationResult<boolean>[] = [];

      for (let i = 0; i < 10_000; i++) {
        results.push(
          evaluate({
            definition,
            environment: 'production',
            entities: { user: { name: `name${i}` } },
            segments: {
              segment1: {
                rules: [
                  {
                    conditions: [[['user', 'name'], Comparator.EQ, `name${i}`]],
                    outcome: {
                      type: 'split',
                      base: ['user', 'name'],
                      passPromille: 99_000, // pass 99%
                    },
                  },
                ],
              },
            },
          }),
        );
      }

      const trueCount = results.filter((r) => r.value).length;
      const falseCount = results.filter((r) => !r.value).length;

      // both should be close to 9900 (99% of 10k)
      expect(trueCount).toBe(9903);
      expect(falseCount).toBe(97);
    });
  });

  it.each<{
    name: string;
    condition: Packed.Condition;
    entities: Record<string, unknown> | undefined;
    segments?: Record<string, Packed.Segment>;
    result: boolean;
  }>([
    // EQ (string)
    {
      name: `${Comparator.EQ} match (string)`,
      condition: [['user', 'id'], Comparator.EQ, 'uid1'],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.EQ} miss (string)`,
      condition: [['user', 'id'], Comparator.EQ, 'uid2'],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.EQ} unset (string)`,
      condition: [['user', 'id'], Comparator.EQ, 'uid2'],
      entities: {},
      result: false,
    },

    // EQ (number)
    {
      name: `${Comparator.EQ} match (number)`,
      condition: [['user', 'age'], Comparator.EQ, 18],
      entities: { user: { age: 18 } },
      result: true,
    },
    {
      name: `${Comparator.EQ} miss (number)`,
      condition: [['user', 'age'], Comparator.EQ, 22],
      entities: { user: { age: 18 } },
      result: false,
    },
    {
      name: `${Comparator.EQ} unset (number)`,
      condition: [['user', 'age'], Comparator.EQ, 22],
      entities: {},
      result: false,
    },

    // NOT_EQ
    {
      name: `${Comparator.NOT_EQ} match`,
      condition: [['user', 'id'], Comparator.NOT_EQ, 'uid1'],
      entities: { user: { id: 'uid2' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_EQ} miss`,
      condition: [['user', 'id'], Comparator.NOT_EQ, 'uid1'],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_EQ} unset`,
      condition: [['user', 'id'], Comparator.NOT_EQ, 'uid2'],
      entities: {},
      result: true,
    },

    // ONE_OF
    {
      name: `${Comparator.ONE_OF} match`,
      condition: [['user', 'id'], Comparator.ONE_OF, ['uid1']],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.ONE_OF} miss`,
      condition: [['user', 'id'], Comparator.ONE_OF, ['uid2']],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.ONE_OF} unset`,
      condition: [['user', 'id'], Comparator.ONE_OF, ['uid2']],
      entities: {},
      result: false,
    },

    // NOT_ONE_OF
    {
      name: `${Comparator.NOT_ONE_OF} match`,
      condition: [['user', 'id'], Comparator.NOT_ONE_OF, ['uid2']],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_ONE_OF} miss`,
      condition: [['user', 'id'], Comparator.NOT_ONE_OF, ['uid1']],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_ONE_OF} unset`,
      condition: [['user', 'id'], Comparator.NOT_ONE_OF, ['uid2']],
      entities: {},
      result: false,
    },

    // NOT_EQ (segment)
    {
      name: `${Comparator.NOT_EQ} segment match`,
      condition: ['segment', Comparator.NOT_EQ, 'segment1'],
      entities: { user: { name: 'Jim' } },
      segments: {
        segment1: {
          rules: [
            {
              conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
              outcome: 1 as const,
            },
          ],
        },
      },
      result: true,
    },
    {
      name: `${Comparator.NOT_EQ} segment miss`,
      condition: ['segment', Comparator.NOT_EQ, 'segment1'],
      entities: { user: { name: 'Joe' } },
      segments: {
        segment1: {
          rules: [
            {
              conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
              outcome: 1 as const,
            },
          ],
        },
      },
      result: false,
    },

    // NOT_ONE_OF (segment)
    {
      name: `${Comparator.NOT_ONE_OF} segment match`,
      condition: ['segment', Comparator.NOT_ONE_OF, ['segment1', 'segment2']],
      entities: { user: { name: 'Jim' } },
      segments: {
        segment1: {
          rules: [
            {
              conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
              outcome: 1 as const,
            },
          ],
        },
        segment2: {
          rules: [
            {
              conditions: [[['user', 'name'], Comparator.EQ, 'Alice']],
              outcome: 1 as const,
            },
          ],
        },
      },
      result: true,
    },
    {
      name: `${Comparator.NOT_ONE_OF} segment miss`,
      condition: ['segment', Comparator.NOT_ONE_OF, ['segment1', 'segment2']],
      entities: { user: { name: 'Joe' } },
      segments: {
        segment1: {
          rules: [
            {
              conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
              outcome: 1 as const,
            },
          ],
        },
        segment2: {
          rules: [
            {
              conditions: [[['user', 'name'], Comparator.EQ, 'Alice']],
              outcome: 1 as const,
            },
          ],
        },
      },
      result: false,
    },
    {
      name: `${Comparator.NOT_ONE_OF} segment nonexistent`,
      condition: ['segment', Comparator.NOT_ONE_OF, ['nonexistent_segment']],
      entities: { user: { name: 'Joe' } },
      segments: {},
      result: false,
    },

    // CONTAINS_ALL_OF
    {
      name: `${Comparator.CONTAINS_ALL_OF} match`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['team1', 'team2'],
      ],
      entities: { user: { teamIds: ['team2', 'team1'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} partial match`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['team1', 'team2'],
      ],
      entities: { user: { teamIds: ['team2'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} miss`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_ALL_OF, ['team1']],
      entities: { user: { teamIds: ['team2'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} unset`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_ALL_OF, ['team1']],
      entities: {},
      result: false,
    },
    {
      // it's on the system to forbid creation of empty arrays on the rhs, but
      // we should not special case it when evaluating
      name: `${Comparator.CONTAINS_ALL_OF} empty array`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_ALL_OF, []],
      entities: { user: { teamIds: [] } },
      result: true,
    },
    {
      // it's on the system to forbid creation of empty arrays on the rhs, but
      // we should not special case it when evaluating
      name: `${Comparator.CONTAINS_ALL_OF} empty array`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_ALL_OF, []],
      entities: { user: { teamIds: ['team1'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} non-string rhs with unique string lhs`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['team1', 123],
      ],
      entities: { user: { teamIds: ['team1'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} non-string rhs with empty lhs`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_ALL_OF, [123]],
      entities: { user: { teamIds: [] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} non-string rhs with duplicate string lhs`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['team1', 123],
      ],
      entities: { user: { teamIds: ['team1', 'team1'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} matching non-string element`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['team1', 123],
      ],
      entities: { user: { teamIds: ['team1', 123] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} does not coerce string and number`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_ALL_OF, [123]],
      entities: { user: { teamIds: ['123'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} null rhs with unique string lhs`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['team1', null] as unknown as Packed.RHS,
      ],
      entities: { user: { teamIds: ['team1'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} non-string rhs with ignoreCase`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['TEAM1', 123],
        'i',
      ],
      entities: { user: { teamIds: ['team1'] } },
      result: false,
    },

    // CONTAINS_NONE_OF
    {
      name: `${Comparator.CONTAINS_NONE_OF} match`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, ['team1']],
      entities: { user: { teamIds: ['team2'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} partial match`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_NONE_OF,
        ['team1', 'team2'],
      ],
      entities: { user: { teamIds: ['team1'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} miss`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, ['team1']],
      entities: { user: { teamIds: ['team1'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} unset entity`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, ['team1']],
      entities: {},
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} unset attribute`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, ['team1']],
      entities: { user: { id: 'foo' } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} empty array`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, ['team1']],
      entities: { user: { teamIds: [] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} null array`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, ['team1']],
      entities: { user: { teamIds: [null] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} null`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, ['team1']],
      entities: { user: { teamIds: null } },
      result: true,
    },
    {
      // we return true as there is no lhs array, so it can't contain any of the values
      name: `${Comparator.CONTAINS_NONE_OF} string`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, ['team1']],
      entities: { user: { teamIds: 'team1' } },
      result: true,
    },
    {
      // it's on the system to forbid creation of empty arrays on the rhs, but
      // we should not special case it when evaluating
      name: `${Comparator.CONTAINS_NONE_OF} empty array`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, []],
      entities: { user: { teamIds: [] } },
      result: true,
    },
    {
      // it's on the system to forbid creation of empty arrays on the rhs, but
      // we should not special case it when evaluating
      name: `${Comparator.CONTAINS_NONE_OF} empty array`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_NONE_OF, []],
      entities: { user: { teamIds: ['team1'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} non-string rhs match`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_NONE_OF,
        ['team1', 123],
      ],
      entities: { user: { teamIds: [123] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} does not coerce string and number`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_NONE_OF,
        ['team1', 123],
      ],
      entities: { user: { teamIds: ['123'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} duplicate string rhs`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_NONE_OF,
        ['team1', 'team1'],
      ],
      entities: { user: { teamIds: ['team1'] } },
      result: false,
    },

    // CONTAINS_ANY_OF
    {
      name: `${Comparator.CONTAINS_ANY_OF} match`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['team1', 'team2'],
      ],
      entities: { user: { teamIds: ['team2'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_ANY_OF} miss`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['team1', 'team2'],
      ],
      entities: { user: { teamIds: ['team3'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ANY_OF} unset`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['team1', 'team2'],
      ],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ANY_OF} invalid`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['team1', 'team2'],
      ],
      entities: { user: { teamIds: null } },
      result: false,
    },
    {
      // it's on the system to forbid creation of empty arrays on the rhs, but
      // we should not special case it when evaluating
      name: `${Comparator.CONTAINS_ANY_OF} empty array`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_ANY_OF, []],
      entities: { user: { teamIds: [] } },
      result: false,
    },
    {
      // it's on the system to forbid creation of empty arrays on the rhs, but
      // we should not special case it when evaluating
      name: `${Comparator.CONTAINS_ANY_OF} empty array`,
      condition: [['user', 'teamIds'], Comparator.CONTAINS_ANY_OF, []],
      entities: { user: { teamIds: ['team1'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ANY_OF} non-string rhs match`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['team1', 123],
      ],
      entities: { user: { teamIds: [123] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_ANY_OF} does not coerce string and number`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['team1', 123],
      ],
      entities: { user: { teamIds: ['123'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ANY_OF} duplicate string rhs`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['team1', 'team1'],
      ],
      entities: { user: { teamIds: ['team1'] } },
      result: true,
    },

    // STARTS_WITH
    {
      name: `${Comparator.STARTS_WITH} match`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'joe'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.STARTS_WITH} miss`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'jim'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.STARTS_WITH} unset`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'joe'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.STARTS_WITH} invalid`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'joe'],
      entities: { user: { id: null } },
      result: false,
    },

    // NOT_STARTS_WITH
    {
      name: `${Comparator.NOT_STARTS_WITH} match`,
      condition: [['user', 'id'], Comparator.NOT_STARTS_WITH, 'jim'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_STARTS_WITH} miss`,
      condition: [['user', 'id'], Comparator.NOT_STARTS_WITH, 'joe'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_STARTS_WITH} unset`,
      condition: [['user', 'id'], Comparator.NOT_STARTS_WITH, 'joe'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.NOT_STARTS_WITH} invalid`,
      condition: [['user', 'id'], Comparator.NOT_STARTS_WITH, 'joe'],
      entities: { user: { id: null } },
      result: false,
    },

    // ENDS_WITH
    {
      name: `${Comparator.ENDS_WITH} match`,
      condition: [['user', 'id'], Comparator.ENDS_WITH, 'son'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.ENDS_WITH} miss`,
      condition: [['user', 'id'], Comparator.ENDS_WITH, 'jim'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.ENDS_WITH} unset`,
      condition: [['user', 'id'], Comparator.ENDS_WITH, 'son'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.ENDS_WITH} invalid`,
      condition: [['user', 'id'], Comparator.ENDS_WITH, 'son'],
      entities: { user: { id: null } },
      result: false,
    },

    // NOT_ENDS_WITH
    {
      name: `${Comparator.NOT_ENDS_WITH} match`,
      condition: [['user', 'id'], Comparator.NOT_ENDS_WITH, 'jim'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_ENDS_WITH} miss`,
      condition: [['user', 'id'], Comparator.NOT_ENDS_WITH, 'son'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_ENDS_WITH} unset`,
      condition: [['user', 'id'], Comparator.NOT_ENDS_WITH, 'jim'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.NOT_ENDS_WITH} invalid`,
      condition: [['user', 'id'], Comparator.NOT_ENDS_WITH, 'jim'],
      entities: { user: { id: null } },
      result: false,
    },

    // CONTAINS
    {
      name: `${Comparator.CONTAINS} match`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'wilk'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS} miss`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'smith'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS} unset`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'wilk'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS} invalid`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'wilk'],
      entities: { user: { id: null } },
      result: false,
    },

    // NOT_CONTAINS
    {
      name: `${Comparator.NOT_CONTAINS} match`,
      condition: [['user', 'id'], Comparator.NOT_CONTAINS, 'smith'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_CONTAINS} miss`,
      condition: [['user', 'id'], Comparator.NOT_CONTAINS, 'wilk'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_CONTAINS} unset`,
      condition: [['user', 'id'], Comparator.NOT_CONTAINS, 'smith'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.NOT_CONTAINS} invalid`,
      condition: [['user', 'id'], Comparator.NOT_CONTAINS, 'smith'],
      entities: { user: { id: null } },
      result: false,
    },

    // EXISTS
    {
      name: `${Comparator.EXISTS} match`,
      condition: [['user', 'id'], Comparator.EXISTS],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.EXISTS} miss on null`,
      condition: [['user', 'id'], Comparator.EXISTS],
      entities: { user: { id: null } },
      result: false,
    },
    {
      name: `${Comparator.EXISTS} miss on undefined`,
      condition: [['user', 'id'], Comparator.EXISTS],
      entities: { user: { id: undefined } },
      result: false,
    },

    // NOT_EXISTS
    {
      name: `${Comparator.NOT_EXISTS} match on undefined`,
      condition: [['user', 'id'], Comparator.NOT_EXISTS],
      entities: { user: { id: undefined } },
      result: true,
    },
    {
      name: `${Comparator.NOT_EXISTS} match on null`,
      condition: [['user', 'id'], Comparator.NOT_EXISTS],
      entities: { user: { id: null } },
      result: true,
    },
    {
      name: `${Comparator.NOT_EXISTS} miss`,
      condition: [['user', 'id'], Comparator.NOT_EXISTS],
      entities: { user: { id: 'uid1' } },
      result: false,
    },

    // GT
    {
      name: `${Comparator.GT} match`,
      condition: [['user', 'age'], Comparator.GT, 16],
      entities: { user: { age: 18 } },
      result: true,
    },
    {
      name: `${Comparator.GT} miss`,
      condition: [['user', 'age'], Comparator.GT, 18],
      entities: { user: { age: 16 } },
      result: false,
    },
    {
      name: `${Comparator.GT} undefined`,
      condition: [['user', 'age'], Comparator.GT, 18],
      entities: { user: {} },
      result: false,
    },

    // GTE
    {
      name: `${Comparator.GTE} match`,
      condition: [['user', 'age'], Comparator.GTE, 18],
      entities: { user: { age: 18 } },
      result: true,
    },
    {
      name: `${Comparator.GTE} miss`,
      condition: [['user', 'age'], Comparator.GTE, 18],
      entities: { user: { age: 16 } },
      result: false,
    },
    {
      name: `${Comparator.GTE} undefined`,
      condition: [['user', 'age'], Comparator.GTE, 18],
      entities: { user: {} },
      result: false,
    },

    // LT
    {
      name: `${Comparator.LT} match`,
      condition: [['user', 'age'], Comparator.LT, 18],
      entities: { user: { age: 16 } },
      result: true,
    },
    {
      name: `${Comparator.LT} miss`,
      condition: [['user', 'age'], Comparator.LT, 16],
      entities: { user: { age: 18 } },
      result: false,
    },
    {
      name: `${Comparator.LT} undefined`,
      condition: [['user', 'age'], Comparator.LT, 18],
      entities: { user: {} },
      result: false,
    },

    // LTE
    {
      name: `${Comparator.LTE} match`,
      condition: [['user', 'age'], Comparator.LTE, 18],
      entities: { user: { age: 18 } },
      result: true,
    },
    {
      name: `${Comparator.LTE} miss`,
      condition: [['user', 'age'], Comparator.LTE, 16],
      entities: { user: { age: 18 } },
      result: false,
    },
    {
      name: `${Comparator.LTE} undefined`,
      condition: [['user', 'age'], Comparator.LTE, 18],
      entities: { user: {} },
      result: false,
    },

    // REGEX
    {
      name: `${Comparator.REGEX} match`,
      condition: [
        ['user', 'id'],
        Comparator.REGEX,
        {
          type: 'regex',
          pattern: '^uid',
          flags: 'i',
        },
      ],
      entities: { user: { id: 'UID1' } },
      result: true,
    },
    {
      name: `${Comparator.REGEX} miss`,
      condition: [
        ['user', 'id'],
        Comparator.REGEX,
        {
          type: 'regex',
          pattern: '^uid',
          flags: 'i',
        },
      ],
      entities: { user: { id: 'foo' } },
      result: false,
    },
    {
      name: `${Comparator.REGEX} undefined`,
      condition: [
        ['user', 'id'],
        Comparator.REGEX,
        {
          type: 'regex',
          pattern: '^uid',
          flags: 'i',
        },
      ],
      entities: { user: {} },
      result: false,
    },

    // NOT_REGEX
    {
      name: `${Comparator.NOT_REGEX} match`,
      condition: [
        ['user', 'id'],
        Comparator.NOT_REGEX,
        {
          type: 'regex',
          pattern: '^uid',
          flags: 'i',
        },
      ],
      entities: { user: { id: 'foo' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_REGEX} miss`,
      condition: [
        ['user', 'id'],
        Comparator.NOT_REGEX,
        {
          type: 'regex',
          pattern: '^uid',
          flags: 'i',
        },
      ],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_REGEX} undefined`,
      condition: [
        ['user', 'id'],
        Comparator.NOT_REGEX,
        {
          type: 'regex',
          pattern: '^uid',
          flags: 'i',
        },
      ],
      entities: { user: {} },
      result: false,
    },

    // BEFORE
    {
      name: `${Comparator.BEFORE} match`,
      condition: [
        ['user', 'createdAt'],
        Comparator.BEFORE,
        '2000-01-01T00:00:00.000Z',
      ],
      entities: { user: { createdAt: '1970-01-01T00:00:00.000Z' } },
      result: true,
    },
    {
      name: `${Comparator.BEFORE} miss`,
      condition: [
        ['user', 'createdAt'],
        Comparator.BEFORE,
        '1970-01-01T00:00:00.000Z',
      ],
      entities: { user: { createdAt: '2000-01-01T00:00:00.000Z' } },
      result: false,
    },
    {
      name: `${Comparator.BEFORE} undefined`,
      condition: [
        ['user', 'createdAt'],
        Comparator.BEFORE,
        '1970-01-01T00:00:00.000Z',
      ],
      entities: { user: {} },
      result: false,
    },

    // AFTER
    {
      name: `${Comparator.AFTER} match`,
      condition: [
        ['user', 'createdAt'],
        Comparator.AFTER,
        '1970-01-01T00:00:00.000Z',
      ],
      entities: { user: { createdAt: '2000-01-01T00:00:00.000Z' } },
      result: true,
    },
    {
      name: `${Comparator.AFTER} miss`,
      condition: [
        ['user', 'createdAt'],
        Comparator.AFTER,
        '2000-01-01T00:00:00.000Z',
      ],
      entities: { user: { createdAt: '1970-01-01T00:00:00.000Z' } },
      result: false,
    },
    {
      name: `${Comparator.AFTER} undefined`,
      condition: [
        ['user', 'createdAt'],
        Comparator.AFTER,
        '2000-01-01T00:00:00.000Z',
      ],
      entities: { user: {} },
      result: false,
    },

    // ---- Case-insensitive via string shorthand: 'i' ----

    // EQ 'i'
    {
      name: `${Comparator.EQ} case-insensitive match (different case, 'i')`,
      condition: [['user', 'id'], Comparator.EQ, 'UID1', 'i'],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.EQ} case-insensitive match (same case, 'i')`,
      condition: [['user', 'id'], Comparator.EQ, 'uid1', 'i'],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.EQ} case-insensitive miss ('i')`,
      condition: [['user', 'id'], Comparator.EQ, 'uid2', 'i'],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.EQ} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.EQ, 'uid1', 'i'],
      entities: {},
      result: false,
    },
    {
      name: `${Comparator.EQ} case-insensitive with number (no effect, 'i')`,
      condition: [['user', 'age'], Comparator.EQ, 42, 'i'],
      entities: { user: { age: 42 } },
      result: true,
    },

    // NOT_EQ 'i'
    {
      name: `${Comparator.NOT_EQ} case-insensitive match ('i')`,
      condition: [['user', 'id'], Comparator.NOT_EQ, 'uid2', 'i'],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_EQ} case-insensitive miss (different case, 'i')`,
      condition: [['user', 'id'], Comparator.NOT_EQ, 'UID1', 'i'],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_EQ} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.NOT_EQ, 'uid1', 'i'],
      entities: {},
      result: true,
    },

    // ONE_OF 'i'
    {
      name: `${Comparator.ONE_OF} case-insensitive match (different case, 'i')`,
      condition: [['user', 'id'], Comparator.ONE_OF, ['UID1', 'UID2'], 'i'],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.ONE_OF} case-insensitive miss ('i')`,
      condition: [['user', 'id'], Comparator.ONE_OF, ['uid2'], 'i'],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.ONE_OF} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.ONE_OF, ['uid1'], 'i'],
      entities: {},
      result: false,
    },

    // NOT_ONE_OF 'i'
    {
      name: `${Comparator.NOT_ONE_OF} case-insensitive match ('i')`,
      condition: [['user', 'id'], Comparator.NOT_ONE_OF, ['uid2'], 'i'],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_ONE_OF} case-insensitive miss (different case, 'i')`,
      condition: [['user', 'id'], Comparator.NOT_ONE_OF, ['UID1'], 'i'],
      entities: { user: { id: 'uid1' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_ONE_OF} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.NOT_ONE_OF, ['uid2'], 'i'],
      entities: {},
      result: false,
    },

    // CONTAINS_ALL_OF 'i'
    {
      name: `${Comparator.CONTAINS_ALL_OF} case-insensitive match (different case, 'i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['TEAM1', 'TEAM2'],
        'i',
      ],
      entities: { user: { teamIds: ['team2', 'team1'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} case-insensitive partial match ('i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['TEAM1', 'TEAM2'],
        'i',
      ],
      entities: { user: { teamIds: ['team2'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} case-insensitive miss ('i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['TEAM1'],
        'i',
      ],
      entities: { user: { teamIds: ['team2'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ALL_OF} case-insensitive unset ('i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ALL_OF,
        ['TEAM1'],
        'i',
      ],
      entities: {},
      result: false,
    },

    // CONTAINS_ANY_OF 'i'
    {
      name: `${Comparator.CONTAINS_ANY_OF} case-insensitive match (different case, 'i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['TEAM1', 'TEAM2'],
        'i',
      ],
      entities: { user: { teamIds: ['team2'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_ANY_OF} case-insensitive miss ('i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['TEAM1', 'TEAM2'],
        'i',
      ],
      entities: { user: { teamIds: ['team3'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_ANY_OF} case-insensitive unset ('i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_ANY_OF,
        ['TEAM1'],
        'i',
      ],
      entities: { user: {} },
      result: false,
    },

    // CONTAINS_NONE_OF 'i'
    {
      name: `${Comparator.CONTAINS_NONE_OF} case-insensitive match (different case, 'i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_NONE_OF,
        ['TEAM1'],
        'i',
      ],
      entities: { user: { teamIds: ['team2'] } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} case-insensitive miss (different case, 'i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_NONE_OF,
        ['TEAM1'],
        'i',
      ],
      entities: { user: { teamIds: ['team1'] } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS_NONE_OF} case-insensitive unset entity ('i')`,
      condition: [
        ['user', 'teamIds'],
        Comparator.CONTAINS_NONE_OF,
        ['TEAM1'],
        'i',
      ],
      entities: {},
      result: true,
    },

    // STARTS_WITH 'i'
    {
      name: `${Comparator.STARTS_WITH} case-insensitive match (different case, 'i')`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'JOE', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.STARTS_WITH} case-insensitive miss ('i')`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'jim', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.STARTS_WITH} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'JOE', 'i'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.STARTS_WITH} case-insensitive invalid ('i')`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'JOE', 'i'],
      entities: { user: { id: null } },
      result: false,
    },

    // NOT_STARTS_WITH 'i'
    {
      name: `${Comparator.NOT_STARTS_WITH} case-insensitive match ('i')`,
      condition: [['user', 'id'], Comparator.NOT_STARTS_WITH, 'jim', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_STARTS_WITH} case-insensitive miss (different case, 'i')`,
      condition: [['user', 'id'], Comparator.NOT_STARTS_WITH, 'JOE', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_STARTS_WITH} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.NOT_STARTS_WITH, 'JOE', 'i'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.NOT_STARTS_WITH} case-insensitive invalid ('i')`,
      condition: [['user', 'id'], Comparator.NOT_STARTS_WITH, 'JOE', 'i'],
      entities: { user: { id: null } },
      result: false,
    },

    // ENDS_WITH 'i'
    {
      name: `${Comparator.ENDS_WITH} case-insensitive match (different case, 'i')`,
      condition: [['user', 'id'], Comparator.ENDS_WITH, 'SON', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.ENDS_WITH} case-insensitive miss ('i')`,
      condition: [['user', 'id'], Comparator.ENDS_WITH, 'jim', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.ENDS_WITH} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.ENDS_WITH, 'SON', 'i'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.ENDS_WITH} case-insensitive invalid ('i')`,
      condition: [['user', 'id'], Comparator.ENDS_WITH, 'SON', 'i'],
      entities: { user: { id: null } },
      result: false,
    },

    // NOT_ENDS_WITH 'i'
    {
      name: `${Comparator.NOT_ENDS_WITH} case-insensitive match ('i')`,
      condition: [['user', 'id'], Comparator.NOT_ENDS_WITH, 'jim', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_ENDS_WITH} case-insensitive miss (different case, 'i')`,
      condition: [['user', 'id'], Comparator.NOT_ENDS_WITH, 'SON', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_ENDS_WITH} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.NOT_ENDS_WITH, 'jim', 'i'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.NOT_ENDS_WITH} case-insensitive invalid ('i')`,
      condition: [['user', 'id'], Comparator.NOT_ENDS_WITH, 'jim', 'i'],
      entities: { user: { id: null } },
      result: false,
    },

    // CONTAINS 'i'
    {
      name: `${Comparator.CONTAINS} case-insensitive match (different case, 'i')`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'WILK', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS} case-insensitive miss ('i')`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'smith', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'WILK', 'i'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.CONTAINS} case-insensitive invalid ('i')`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'WILK', 'i'],
      entities: { user: { id: null } },
      result: false,
    },

    // NOT_CONTAINS 'i'
    {
      name: `${Comparator.NOT_CONTAINS} case-insensitive match ('i')`,
      condition: [['user', 'id'], Comparator.NOT_CONTAINS, 'smith', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_CONTAINS} case-insensitive miss (different case, 'i')`,
      condition: [['user', 'id'], Comparator.NOT_CONTAINS, 'WILK', 'i'],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.NOT_CONTAINS} case-insensitive unset ('i')`,
      condition: [['user', 'id'], Comparator.NOT_CONTAINS, 'smith', 'i'],
      entities: { user: {} },
      result: false,
    },
    {
      name: `${Comparator.NOT_CONTAINS} case-insensitive invalid ('i')`,
      condition: [['user', 'id'], Comparator.NOT_CONTAINS, 'smith', 'i'],
      entities: { user: { id: null } },
      result: false,
    },

    // ---- Case-insensitive via object: { i: true } ----

    {
      name: `${Comparator.EQ} case-insensitive match (different case, { i: true })`,
      condition: [['user', 'id'], Comparator.EQ, 'UID1', { i: true }],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.ONE_OF} case-insensitive match (different case, { i: true })`,
      condition: [
        ['user', 'id'],
        Comparator.ONE_OF,
        ['UID1', 'UID2'],
        { i: true },
      ],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.STARTS_WITH} case-insensitive match (different case, { i: true })`,
      condition: [['user', 'id'], Comparator.STARTS_WITH, 'JOE', { i: true }],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.CONTAINS} case-insensitive match (different case, { i: true })`,
      condition: [['user', 'id'], Comparator.CONTAINS, 'WILK', { i: true }],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },

    // ---- 'i' flag is ignored for non-string comparators ----

    {
      name: `${Comparator.EXISTS} case-insensitive ignored (still matches)`,
      condition: [['user', 'id'], Comparator.EXISTS, undefined, 'i'],
      entities: { user: { id: 'uid1' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_EXISTS} case-insensitive ignored (still matches)`,
      condition: [['user', 'id'], Comparator.NOT_EXISTS, undefined, 'i'],
      entities: { user: {} },
      result: true,
    },
    {
      name: `${Comparator.GT} case-insensitive ignored (numeric comparison unchanged)`,
      condition: [['user', 'age'], Comparator.GT, 20, 'i'],
      entities: { user: { age: 30 } },
      result: true,
    },
    {
      name: `${Comparator.LT} case-insensitive ignored (numeric comparison unchanged)`,
      condition: [['user', 'age'], Comparator.LT, 40, 'i'],
      entities: { user: { age: 30 } },
      result: true,
    },
    {
      name: `${Comparator.GTE} case-insensitive ignored (numeric comparison unchanged)`,
      condition: [['user', 'age'], Comparator.GTE, 30, 'i'],
      entities: { user: { age: 30 } },
      result: true,
    },
    {
      name: `${Comparator.LTE} case-insensitive ignored (numeric comparison unchanged)`,
      condition: [['user', 'age'], Comparator.LTE, 30, 'i'],
      entities: { user: { age: 30 } },
      result: true,
    },
    {
      name: `${Comparator.REGEX} case-insensitive ignored (uses raw values)`,
      condition: [
        ['user', 'id'],
        Comparator.REGEX,
        { type: 'regex', pattern: '^joe', flags: '' },
        'i',
      ],
      entities: { user: { id: 'joewilkinson' } },
      result: true,
    },
    {
      name: `${Comparator.NOT_REGEX} case-insensitive ignored (uses raw values)`,
      condition: [
        ['user', 'id'],
        Comparator.NOT_REGEX,
        { type: 'regex', pattern: '^joe', flags: '' },
        'i',
      ],
      entities: { user: { id: 'joewilkinson' } },
      result: false,
    },
    {
      name: `${Comparator.BEFORE} case-insensitive ignored (date comparison unchanged)`,
      condition: [['user', 'createdAt'], Comparator.BEFORE, '2025-01-02', 'i'],
      entities: { user: { createdAt: '2025-01-01' } },
      result: true,
    },
    {
      name: `${Comparator.AFTER} case-insensitive ignored (date comparison unchanged)`,
      condition: [['user', 'createdAt'], Comparator.AFTER, '2024-12-31', 'i'],
      entities: { user: { createdAt: '2025-01-01' } },
      result: true,
    },
  ])('should evaluate comparator $name', ({
    condition,
    entities,
    segments,
    result,
  }) => {
    expect(
      evaluate({
        definition: {
          seed: undefined,
          environments: {
            production: {
              rules: [{ conditions: [condition], outcome: 1 }],
              fallthrough: 0,
            },
          },
          variants: [false, true],
        } satisfies Packed.FlagDefinition,
        environment: 'production',
        entities,
        segments,
      }),
    ).toEqual({
      value: result,
      variantId: null,
      reason: result
        ? ResolutionReason.RULE_MATCH
        : ResolutionReason.FALLTHROUGH,
      outcomeType: OutcomeType.VALUE,
    });
  });

  describe('entity property lookup', () => {
    function evalCondition(
      condition: Packed.Condition,
      entities: Record<string, unknown>,
    ): EvaluationResult<boolean> {
      return evaluate({
        definition: {
          environments: {
            production: {
              rules: [{ conditions: [condition], outcome: 1 }],
              fallthrough: 0,
            },
          },
          variants: [false, true],
        },
        environment: 'production',
        entities,
      });
    }

    it.each([
      'toString',
      'constructor',
      '__proto__',
      'hasOwnProperty',
    ])('ignores Object.prototype property "%s"', (key) => {
      expect(
        evalCondition([['user', key], Comparator.EXISTS], { user: {} }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });

      expect(
        evalCondition([['user', key], Comparator.NOT_EXISTS], { user: {} }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('ignores nested prototype-chain traversal', () => {
      expect(
        evalCondition(
          [['user', 'constructor', 'name'], Comparator.EQ, 'Object'],
          { user: {} },
        ),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('ignores inherited properties on entity objects and targets', () => {
      expect(
        evalCondition([['user', 'role'], Comparator.EQ, 'admin'], {
          user: Object.create({ role: 'admin' }),
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });

      expect(
        evalCondition(
          [['user', 'role'], Comparator.EQ, 'admin'],
          Object.create({ user: { role: 'admin' } }),
        ),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });

      expect(
        evaluate({
          definition: {
            environments: {
              production: {
                targets: [{}, { user: { name: ['Joe'] } }],
                fallthrough: 0,
              },
            },
            variants: [false, true],
          } satisfies Packed.FlagDefinition,
          environment: 'production',
          entities: { user: Object.create({ name: 'Joe' }) },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('reads own properties on null-prototype objects', () => {
      const user = Object.assign(Object.create(null), { id: 'u1' });
      const entities = Object.assign(Object.create(null), { user });

      expect(
        evalCondition([['user', 'id'], Comparator.EQ, 'u1'], entities),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('reads own array elements and ignores Array.prototype methods', () => {
      const entities = { user: { tags: ['alpha', 'beta'] } };

      expect(
        evalCondition([['user', 'tags', 1], Comparator.EQ, 'beta'], entities)
          .value,
      ).toBe(true);

      expect(
        evalCondition([['user', 'tags', 'push'], Comparator.EXISTS], entities)
          .value,
      ).toBe(false);
    });

    it.each<{
      label: string;
      entities: Record<string, unknown>;
      path: (string | number)[];
    }>([
      {
        label: 'string property',
        entities: { user: 'alice' },
        path: ['user', 'id'],
      },
      { label: 'string index', entities: { user: 'alice' }, path: ['user', 0] },
      {
        label: 'string length',
        entities: { user: 'alice' },
        path: ['user', 'length'],
      },
      {
        label: 'number property',
        entities: { user: 42 },
        path: ['user', 'id'],
      },
      {
        label: 'boolean property',
        entities: { user: true },
        path: ['user', 'id'],
      },
    ])('treats traversal through primitive ($label) as missing without throwing', ({
      entities,
      path,
    }) => {
      expect(evalCondition([path, Comparator.EXISTS], entities)).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });
  });

  describe('regex input length limit', () => {
    it('should return false for REGEX when input exceeds MAX_REGEX_INPUT_LENGTH', () => {
      const longString = 'a'.repeat(10_001);
      expect(
        evaluate({
          definition: {
            seed: undefined,
            environments: {
              production: {
                rules: [
                  {
                    conditions: [
                      [
                        ['user', 'id'],
                        Comparator.REGEX,
                        { type: 'regex', pattern: 'a+', flags: '' },
                      ],
                    ],
                    outcome: 1,
                  },
                ],
                fallthrough: 0,
              },
            },
            variants: [false, true],
          } satisfies Packed.FlagDefinition,
          environment: 'production',
          entities: { user: { id: longString } },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    it('should return false for NOT_REGEX when input exceeds MAX_REGEX_INPUT_LENGTH', () => {
      const longString = 'a'.repeat(10_001);
      expect(
        evaluate({
          definition: {
            seed: undefined,
            environments: {
              production: {
                rules: [
                  {
                    conditions: [
                      [
                        ['user', 'id'],
                        Comparator.NOT_REGEX,
                        { type: 'regex', pattern: 'b+', flags: '' },
                      ],
                    ],
                    outcome: 1,
                  },
                ],
                fallthrough: 0,
              },
            },
            variants: [false, true],
          } satisfies Packed.FlagDefinition,
          environment: 'production',
          entities: { user: { id: longString } },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      });
    });

    describe.each([
      Comparator.REGEX,
      Comparator.NOT_REGEX,
    ])('%s cached evaluation', (comparator) => {
      it.each([
        '',
        'g',
        'y',
        'gy',
        'yg',
        'gg',
        'yy',
        'giy',
        'yig',
      ])('returns stable results across users and retries with flags "%s"', (flags) => {
        const regex = { type: 'regex' as const, pattern: '^banned-', flags };
        const definition: Packed.FlagDefinition = {
          seed: undefined,
          environments: {
            production: {
              rules: [
                {
                  conditions: [[['user', 'id'], comparator, regex]],
                  outcome: 1,
                },
              ],
              fallthrough: 0,
            },
          },
          variants: [false, true],
        };

        for (const id of [
          'banned-alice',
          'banned-bob',
          'banned-bob',
          'allowed-carol',
          'banned-alice',
          'BANNED-dave',
        ]) {
          const matches =
            id.startsWith('banned-') ||
            (flags.includes('i') && id.startsWith('BANNED-'));
          const value = comparator === Comparator.REGEX ? matches : !matches;
          expect(
            evaluate({
              definition,
              environment: 'production',
              entities: { user: { id } },
            }),
          ).toEqual({
            value,
            variantId: null,
            reason: value
              ? ResolutionReason.RULE_MATCH
              : ResolutionReason.FALLTHROUGH,
            outcomeType: OutcomeType.VALUE,
          });
        }
      });
    });

    it('should still match REGEX when input is within limit', () => {
      const okString = 'a'.repeat(10_000);
      expect(
        evaluate({
          definition: {
            seed: undefined,
            environments: {
              production: {
                rules: [
                  {
                    conditions: [
                      [
                        ['user', 'id'],
                        Comparator.REGEX,
                        { type: 'regex', pattern: 'a+', flags: '' },
                      ],
                    ],
                    outcome: 1,
                  },
                ],
                fallthrough: 0,
              },
            },
            variants: [false, true],
          } satisfies Packed.FlagDefinition,
          environment: 'production',
          entities: { user: { id: okString } },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      });
    });
  });

  describe('splits', () => {
    it.each<{
      name: string;
      seed: number;
      split: Packed.SplitOutcome;
      variants: Packed.FlagDefinition['variants'];
      entities: Record<string, unknown> | undefined;
      result: boolean | string;
    }>([
      {
        name: 'shows the default when the entity does not exist',
        seed: 7,
        split: {
          type: 'split',
          base: ['user', 'id'],
          defaultVariant: 0,
          weights: [0, 10000],
        },
        variants: [false, true],
        entities: {},
        result: false,
      },
      {
        name: 'splits when all traffic goes to the second variant',
        seed: 7,
        split: {
          type: 'split',
          base: ['user', 'id'],
          defaultVariant: 0,
          weights: [0, 10000],
        },
        variants: [false, true],
        entities: { user: { id: 'uid1' } },
        result: true,
      },
      {
        name: 'splits to last when there are many buckets',
        seed: 7,
        split: {
          type: 'split',
          base: ['user', 'id'],
          defaultVariant: 0,
          weights: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10000],
        },
        variants: 'abcdefghijlmn'.split(''),
        entities: { user: { id: 'uid1' } },
        result: 'n',
      },
      {
        name: 'splits in between when there are many buckets',
        seed: 7,
        split: {
          type: 'split',
          base: ['user', 'id'],
          defaultVariant: 0,
          weights: [0, 0, 0, 0, 0, 0, 0, 0, 0, 10000, 0, 0, 0],
        },
        variants: 'abcdefghijlmn'.split(''),
        entities: { user: { id: 'uid1' } },
        result: 'j',
      },
      {
        name: 'splits 50/50 to true (seed 7)',
        seed: 7,
        split: {
          type: 'split',
          base: ['user', 'id'],
          defaultVariant: 0,
          weights: [5000, 5000],
        },
        variants: [false, true],
        entities: { user: { id: 'uid1' } },
        result: false,
      },
      {
        name: 'splits 50/50 to false (seed 9)',
        seed: 9,
        split: {
          type: 'split',
          base: ['user', 'id'],
          defaultVariant: 0,
          weights: [5000, 5000],
        },
        variants: [false, true],
        entities: { user: { id: 'uid1' } },
        result: true,
      },
    ])('$name', ({ split, seed, variants, entities, result }) => {
      expect(
        evaluate({
          definition: {
            environments: { production: { fallthrough: split } },
            seed,
            variants,
          } satisfies Packed.FlagDefinition,
          environment: 'production',
          entities,
        }),
      ).toEqual({
        value: result,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.SPLIT,
      });
    });

    it('distributes more or less evenly with 10k evaluations regardless of weights', () => {
      const getTotals = (weights: number[], seed: number) => {
        const totals = { a: 0, b: 0, c: 0, d: 0 };
        for (let i = 0; i < 10_000; i++) {
          const result = evaluate({
            definition: {
              environments: {
                production: {
                  fallthrough: {
                    type: 'split',
                    base: ['user', 'id'],
                    defaultVariant: 0,
                    weights,
                  },
                },
              },
              variants: ['a', 'b', 'c', 'd'],
              seed,
            } satisfies Packed.FlagDefinition,
            environment: 'production',
            entities: { user: { id: `uid${i}` } },
          }).value as 'a' | 'b' | 'c' | 'd';
          totals[result]++;
        }
        return totals;
      };

      // these show how many people were assigned to each group,
      // an ideal distribution would assign 2500 to each group
      const expectedTotals = {
        a: 2477,
        b: 2602,
        c: 2458,
        d: 2463,
      };
      expect(getTotals([1, 1, 1, 1], 9)).toEqual(expectedTotals);
      expect(getTotals([1000, 1000, 1000, 1000], 9)).toEqual(expectedTotals);
    });

    it.each([
      { weights: [30_000, 70_000] },
      { weights: [1, 99] },
      { weights: [10_000, 20_000, 30_000, 40_000] },
      { weights: [1, 1, 1, 1] },
    ])('assigns roughly proportional to weights $weights across many ids (statistical check)', ({
      weights,
    }) => {
      const N = 20_000;
      const variants = weights.map((_, i) => `v${i}`);
      const counts = new Array(weights.length).fill(0) as number[];

      for (let i = 0; i < N; i++) {
        const result = evaluate({
          definition: {
            environments: {
              production: {
                fallthrough: {
                  type: 'split',
                  base: ['user', 'id'],
                  defaultVariant: 0,
                  weights,
                },
              },
            },
            variants,
            seed: 7,
          } satisfies Packed.FlagDefinition,
          environment: 'production',
          entities: { user: { id: `uid${i}` } },
        }).value as string;
        counts[variants.indexOf(result)]!++;
      }

      // Expected count per variant under its configured weight, with a
      // binomial standard error; assignment is hash-based (deterministic),
      // so this is not flaky, but confirms the actual split tracks the
      // configured weight ratios rather than some other distribution.
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      weights.forEach((weight, index) => {
        const p = weight / totalWeight;
        const expected = N * p;
        const stderr = Math.sqrt(N * p * (1 - p));
        expect(counts[index]).toBeGreaterThan(expected - 4 * stderr);
        expect(counts[index]).toBeLessThan(expected + 4 * stderr);
      });
    });
  });

  describe('rollouts', () => {
    const HOUR = 60 * 60 * 1000;
    const startTimestamp = 1_000_000_000_000;

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const makeRollout = (
      overrides: Partial<Packed.RolloutOutcome> = {},
    ): Packed.RolloutOutcome => ({
      type: 'rollout',
      base: ['user', 'id'],
      startTimestamp,
      rollFromVariant: 0,
      rollToVariant: 1,
      defaultVariant: 0,
      slots: [
        [0, 6 * HOUR], // 0% for 6h
        [50_000, 6 * HOUR], // 50% for 6h
      ],
      ...overrides,
    });

    it('serves rollFromVariant before startTimestamp', () => {
      vi.setSystemTime(startTimestamp - 1);
      expect(
        evaluate({
          definition: {
            environments: { production: { fallthrough: makeRollout() } },
            seed: 7,
            variants: [false, true],
          },
          environment: 'production',
          entities: { user: { id: 'uid1' } },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.ROLLOUT,
      });
    });

    it('serves rollFromVariant at 0% (initial slot)', () => {
      vi.setSystemTime(startTimestamp);
      expect(
        evaluate({
          definition: {
            environments: { production: { fallthrough: makeRollout() } },
            seed: 7,
            variants: [false, true],
          },
          environment: 'production',
          entities: { user: { id: 'uid1' } },
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.ROLLOUT,
      });
    });

    it('serves rollToVariant at 100% (final slot)', () => {
      vi.setSystemTime(startTimestamp + 12 * HOUR);
      expect(
        evaluate({
          definition: {
            environments: { production: { fallthrough: makeRollout() } },
            seed: 7,
            variants: [false, true],
          },
          environment: 'production',
          entities: { user: { id: 'uid1' } },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.ROLLOUT,
      });
    });

    it('serves defaultVariant when entity attribute is missing', () => {
      vi.setSystemTime(startTimestamp + 12 * HOUR);
      expect(
        evaluate({
          definition: {
            environments: { production: { fallthrough: makeRollout() } },
            seed: 7,
            variants: [false, true],
          },
          environment: 'production',
          entities: {},
        }),
      ).toEqual({
        value: false,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.ROLLOUT,
      });
    });

    it('transitions correctly between slots based on elapsed time', () => {
      vi.setSystemTime(startTimestamp + 6 * HOUR);
      const rollout = makeRollout();

      let trueCount = 0;
      for (let i = 0; i < 1000; i++) {
        const result = evaluate({
          definition: {
            environments: { production: { fallthrough: rollout } },
            seed: 7,
            variants: [false, true],
          },
          environment: 'production',
          entities: { user: { id: `uid${i}` } },
        });
        if (result.value === true) trueCount++;
      }

      // At 50%, roughly half should get true (allow some variance)
      expect(trueCount).toBeGreaterThan(400);
      expect(trueCount).toBeLessThan(600);
    });

    it('distributes monotonically (users who got rollTo at lower % keep it at higher %)', () => {
      const rollout = makeRollout({
        slots: [
          [10_000, 1 * HOUR], // 10% for 1h
          [50_000, 1 * HOUR], // 50% for 1h
        ],
      });

      const usersAtTime = (time: number) => {
        vi.setSystemTime(time);
        const result = new Set<string>();
        for (let i = 0; i < 1000; i++) {
          const uid = `uid${i}`;
          const evalResult = evaluate({
            definition: {
              environments: { production: { fallthrough: rollout } },
              seed: 7,
              variants: [false, true],
            },
            environment: 'production',
            entities: { user: { id: uid } },
          });
          if (evalResult.value === true) result.add(uid);
        }
        return result;
      };

      // 10% slot is active from t=0 to t=1h
      const at10 = usersAtTime(startTimestamp);
      // 50% slot is active from t=1h to t=2h
      const at50 = usersAtTime(startTimestamp + 1 * HOUR);
      // 100% slot is active from t=2h onwards
      const at100 = usersAtTime(startTimestamp + 2 * HOUR);

      // Every user in the 10% group must also be in the 50% group
      for (const uid of at10) {
        expect(at50.has(uid)).toBe(true);
      }
      // Every user in the 50% group must also be in the 100% group
      for (const uid of at50) {
        expect(at100.has(uid)).toBe(true);
      }
      // 100% should include all users
      expect(at100.size).toBe(1000);
    });

    it('goes to 100% after all slots are exhausted', () => {
      vi.setSystemTime(startTimestamp + 100 * HOUR);
      const rollout = makeRollout({
        slots: [
          [0, 1 * HOUR], // 0% for 1h
          [50_000, 1 * HOUR], // 50% for 1h
        ],
      });

      let trueCount = 0;
      for (let i = 0; i < 1000; i++) {
        const result = evaluate({
          definition: {
            environments: { production: { fallthrough: rollout } },
            seed: 7,
            variants: [false, true],
          },
          environment: 'production',
          entities: { user: { id: `uid${i}` } },
        });
        if (result.value === true) trueCount++;
      }

      // All users should get rollToVariant
      expect(trueCount).toBe(1000);
    });

    it.each([
      1_000, 10_000, 25_000, 50_000, 75_000, 90_000, 99_000,
    ])('assigns roughly %i/100000 of entities to rollToVariant across many ids (statistical check)', (promille) => {
      const N = 20_000;
      vi.setSystemTime(startTimestamp);
      const rollout = makeRollout({
        slots: [[promille, 100 * HOUR]],
      });

      let rollToCount = 0;
      for (let i = 0; i < N; i++) {
        const result = evaluate({
          definition: {
            environments: { production: { fallthrough: rollout } },
            seed: 7,
            variants: [false, true],
          },
          environment: 'production',
          entities: { user: { id: `uid${i}` } },
        });
        if (result.value === true) rollToCount++;
      }

      // Expected count under the configured promille, with a binomial
      // standard error; assignment is hash-based (deterministic), so this
      // is not flaky, but confirms the actual split tracks the configured
      // percentage rather than some other distribution.
      const p = promille / 100_000;
      const expected = N * p;
      const stderr = Math.sqrt(N * p * (1 - p));
      expect(rollToCount).toBeGreaterThan(expected - 2 * stderr);
      expect(rollToCount).toBeLessThan(expected + 2 * stderr);
    });

    it('works as a rule outcome', () => {
      vi.setSystemTime(startTimestamp + 12 * HOUR);
      expect(
        evaluate({
          definition: {
            environments: {
              production: {
                rules: [
                  {
                    conditions: [[['user', 'plan'], Comparator.EQ, 'pro']],
                    outcome: makeRollout(),
                  },
                ],
                fallthrough: 0,
              },
            },
            seed: 7,
            variants: [false, true],
          },
          environment: 'production',
          entities: { user: { id: 'uid1', plan: 'pro' } },
        }),
      ).toEqual({
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.ROLLOUT,
      });
    });

    describe('assigns identically to the equivalent split (no reassignment on type change)', () => {
      const SEED = 7;
      const VARIANTS = [false, true] as const;
      const USER_COUNT = 1000;

      // Evaluate a rollout pinned to `promille` (single slot active at t=0).
      const rolloutValue = (
        rollFromVariant: number,
        rollToVariant: number,
        promille: number,
        uid: string,
      ): unknown => {
        vi.setSystemTime(startTimestamp);
        return evaluate({
          definition: {
            environments: {
              production: {
                fallthrough: makeRollout({
                  rollFromVariant,
                  rollToVariant,
                  defaultVariant: rollFromVariant,
                  slots: [[promille, 100 * HOUR]],
                }),
              },
            },
            seed: SEED,
            variants: [...VARIANTS],
          },
          environment: 'production',
          entities: { user: { id: uid } },
        }).value;
      };

      // Evaluate the split that expresses the same instantaneous distribution:
      // rollToVariant gets `promille`, rollFromVariant gets the remainder.
      const splitValue = (
        rollFromVariant: number,
        rollToVariant: number,
        promille: number,
        uid: string,
      ): unknown => {
        const weights = [0, 0];
        weights[rollFromVariant] = 100_000 - promille;
        weights[rollToVariant] = promille;
        return evaluate({
          definition: {
            environments: {
              production: {
                fallthrough: {
                  type: 'split',
                  base: ['user', 'id'],
                  defaultVariant: rollFromVariant,
                  weights,
                },
              },
            },
            seed: SEED,
            variants: [...VARIANTS],
          },
          environment: 'production',
          entities: { user: { id: uid } },
        }).value;
      };

      // Both index orderings: rollTo after rollFrom, and rollTo before rollFrom.
      const orderings = [
        {
          rollFromVariant: 0,
          rollToVariant: 1,
          label: 'rollTo index > rollFrom',
        },
        {
          rollFromVariant: 1,
          rollToVariant: 0,
          label: 'rollTo index < rollFrom',
        },
      ];

      for (const { rollFromVariant, rollToVariant, label } of orderings) {
        for (const promille of [1_000, 30_000, 50_000, 70_000, 99_000]) {
          it(`matches split at ${promille / 1_000}% (${label})`, () => {
            for (let i = 0; i < USER_COUNT; i++) {
              const uid = `uid${i}`;
              expect(
                rolloutValue(rollFromVariant, rollToVariant, promille, uid),
              ).toBe(splitValue(rollFromVariant, rollToVariant, promille, uid));
            }
          });
        }
      }
    });
  });
});

describe('experiment metadata', () => {
  const definition = {
    environments: {
      production: {
        rules: [
          {
            conditions: [[['user', 'country'], Comparator.EQ, 'DE']],
            outcome: { type: 'experiment' },
          },
        ],
        fallthrough: 0,
      },
    },
    variants: ['control', 'treatment'],
    variantIds: ['flag-control', 'flag-treatment'],
    seed: 123,
    experiment: {
      id: 'exp_checkout',
      base: ['user', 'key'],
      weights: [0, 1],
      defaultVariant: 0,
      enrollmentSeed: 456,
      rampId: 'ramp_1',
      rampPercentage: 100,
    },
  } satisfies Packed.FlagDefinition;

  it('randomizes an enrolled experiment outcome', () => {
    expect(
      evaluate({
        definition,
        environment: 'production',
        entities: { user: { key: 'user_123', country: 'DE' } },
      }),
    ).toEqual({
      value: 'treatment',
      variantId: 'flag-treatment',
      reason: ResolutionReason.RULE_MATCH,
      outcomeType: OutcomeType.EXPERIMENT,
      experiment: {
        id: 'exp_checkout',
        variantId: 'flag-treatment',
        base: ['user', 'key'],
        rampId: 'ramp_1',
        rampPercentage: 100,
        assignmentReason: 'experiment',
      },
    });
  });

  it('marks a missing experiment base as not enrolled', () => {
    expect(
      evaluate({
        definition,
        environment: 'production',
        entities: { user: { country: 'DE' } },
      }),
    ).toEqual({
      value: 'control',
      variantId: 'flag-control',
      reason: ResolutionReason.RULE_MATCH,
      outcomeType: OutcomeType.EXPERIMENT,
      experiment: {
        id: 'exp_checkout',
        variantId: 'flag-control',
        base: ['user', 'key'],
        rampId: 'ramp_1',
        rampPercentage: 100,
        assignmentReason: 'not-enrolled',
      },
    });
  });

  it('marks a fixed outcome as a non-randomized variant exposure', () => {
    expect(
      evaluate({
        definition,
        environment: 'production',
        entities: { user: { key: 'user_123', country: 'US' } },
      }),
    ).toEqual({
      value: 'control',
      variantId: 'flag-control',
      reason: ResolutionReason.FALLTHROUGH,
      outcomeType: OutcomeType.VALUE,
      experiment: {
        id: 'exp_checkout',
        variantId: 'flag-control',
        base: ['user', 'key'],
        rampId: 'ramp_1',
        rampPercentage: 100,
        assignmentReason: 'variant',
      },
    });
  });

  it('marks an ordinary split as a non-experiment split exposure', () => {
    expect(
      evaluate({
        definition: {
          ...definition,
          environments: {
            production: {
              fallthrough: {
                type: 'split',
                base: ['user', 'key'],
                weights: [1, 0],
                defaultVariant: 0,
              },
            },
          },
        },
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toMatchObject({
      value: 'control',
      outcomeType: OutcomeType.SPLIT,
      experiment: { assignmentReason: 'split' },
    });
  });

  it('marks direct targets as targeted exposures', () => {
    expect(
      evaluate({
        definition: {
          ...definition,
          environments: {
            production: {
              targets: [{ user: { key: ['user_123'] } }],
              fallthrough: { type: 'experiment' },
            },
          },
        },
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toMatchObject({
      value: 'control',
      experiment: { assignmentReason: 'targeted' },
    });
  });

  it('preserves enrolled assignments as ramp percentage increases', () => {
    const makeExperimentDefinition = (
      rampPercentage: number,
    ): Packed.FlagDefinition => ({
      ...definition,
      environments: {
        production: { fallthrough: { type: 'experiment' } },
      },
      experiment: {
        ...definition.experiment,
        weights: [1, 1],
        rampPercentage,
      },
    });
    const splitDefinition: Packed.FlagDefinition = {
      ...definition,
      environments: {
        production: {
          fallthrough: {
            type: 'split',
            base: definition.experiment.base,
            weights: [1, 1],
            defaultVariant: 0,
          },
        },
      },
      experiment: undefined,
    };
    let enrolledAtTwenty = 0;
    let newlyEnrolled = 0;

    for (let index = 0; index < 500; index++) {
      const entities = { user: { key: `user_${index}` } };
      const atTwenty = evaluate({
        definition: makeExperimentDefinition(20),
        environment: 'production',
        entities,
      });
      const atEighty = evaluate({
        definition: makeExperimentDefinition(80),
        environment: 'production',
        entities,
      });

      if (atTwenty.experiment?.assignmentReason === 'experiment') {
        enrolledAtTwenty++;
        expect(atEighty.experiment?.assignmentReason).toBe('experiment');
        expect(atEighty.variantId).toBe(atTwenty.variantId);
      } else if (atEighty.experiment?.assignmentReason === 'experiment') {
        newlyEnrolled++;
      }

      if (atEighty.experiment?.assignmentReason === 'experiment') {
        const withoutExperiment = evaluate({
          definition: splitDefinition,
          environment: 'production',
          entities,
        });
        expect(atEighty.variantId).toBe(withoutExperiment.variantId);
      }
    }

    expect(enrolledAtTwenty).toBeGreaterThan(0);
    expect(newlyEnrolled).toBeGreaterThan(0);
  });
});

describe('experiment layers', () => {
  type Layers = EvaluationParams<unknown>['layers'];

  // With salt 4242, `user_123` is in slot 369 and `user_456` is in slot 310:
  // floor(xxHash32(unit, 4242) * 1000 / 2 ** 32).
  const makeLayers = (slots: unknown): Layers =>
    ({
      layer_checkout: {
        salt: 4242,
        allocations: { exp_checkout: slots },
      },
    }) as Layers;

  const layers = makeLayers([[0, 999]]);

  const experiment = {
    id: 'exp_checkout',
    base: ['user', 'key'],
    weights: [0, 1],
    defaultVariant: 0,
    enrollmentSeed: 456,
    rampId: 'ramp_1',
    rampPercentage: 100,
    layerId: 'layer_checkout',
  } satisfies Packed.experimental_ExperimentDefinition;

  const definition = {
    environments: {
      production: {
        rules: [
          {
            conditions: [[['user', 'country'], Comparator.EQ, 'US']],
            outcome: 0,
          },
        ],
        fallthrough: { type: 'experiment' },
      },
    },
    variants: ['control', 'treatment'],
    variantIds: ['flag-control', 'flag-treatment'],
    seed: 123,
    experiment,
  } satisfies Packed.FlagDefinition;

  const withExperiment = (
    overrides: Record<string, unknown>,
  ): Packed.FlagDefinition => ({
    ...definition,
    experiment: {
      ...experiment,
      ...overrides,
    } as Packed.experimental_ExperimentDefinition,
  });

  const treatment = {
    value: 'treatment',
    variantId: 'flag-treatment',
    reason: ResolutionReason.FALLTHROUGH,
    outcomeType: OutcomeType.EXPERIMENT,
    experiment: {
      id: 'exp_checkout',
      variantId: 'flag-treatment',
      base: ['user', 'key'],
      rampId: 'ramp_1',
      rampPercentage: 100,
      layerId: 'layer_checkout',
      assignmentReason: 'experiment',
    },
  };

  const notInLayer = {
    value: 'control',
    variantId: 'flag-control',
    reason: ResolutionReason.FALLTHROUGH,
    outcomeType: OutcomeType.EXPERIMENT,
    experiment: {
      id: 'exp_checkout',
      variantId: 'flag-control',
      base: ['user', 'key'],
      rampId: 'ramp_1',
      rampPercentage: 100,
      layerId: 'layer_checkout',
      assignmentReason: 'not-in-layer',
    },
  };

  it.each<{ caseName: string; slots: unknown }>([
    { caseName: 'all slots', slots: [[0, 999]] },
    { caseName: 'a single slot', slots: [369] },
    { caseName: 'a range', slots: [[300, 400]] },
    { caseName: 'a range that starts at the slot', slots: [[369, 370]] },
    { caseName: 'a range that ends at the slot', slots: [[368, 369]] },
    { caseName: 'a range of one slot', slots: [[369, 369]] },
    { caseName: 'a sorted mixed list', slots: [0, 369, [600, 700]] },
    { caseName: 'an unsorted mixed list', slots: [[600, 700], 369, 0] },
    { caseName: 'overlapping entries', slots: [[300, 400], [350, 369], 369] },
  ])('assigns a variant when the experiment owns the slot with $caseName', ({
    slots,
  }) => {
    expect(
      evaluate({
        definition,
        layers: makeLayers(slots),
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toEqual(treatment);
  });

  it.each<{ caseName: string; slots: unknown }>([
    { caseName: 'no slots', slots: [] },
    { caseName: 'the slot before', slots: [368] },
    { caseName: 'the slot after', slots: [370] },
    { caseName: 'a range that ends before the slot', slots: [[0, 368]] },
    { caseName: 'a range that starts after the slot', slots: [[370, 999]] },
    { caseName: 'every other slot', slots: [[370, 999], 0, [1, 368]] },
  ])('serves control as not-in-layer when the experiment owns $caseName', ({
    slots,
  }) => {
    expect(
      evaluate({
        definition,
        layers: makeLayers(slots),
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toEqual(notInLayer);
  });

  it('puts each unit in its own slot with the same layer', () => {
    const singleSlotLayers = makeLayers([369]);

    expect(
      evaluate({
        definition,
        layers: singleSlotLayers,
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toEqual(treatment);
    expect(
      evaluate({
        definition,
        layers: singleSlotLayers,
        environment: 'production',
        entities: { user: { key: 'user_456' } },
      }),
    ).toEqual(notInLayer);
  });

  it('serves control as not-in-layer when another experiment owns the slot', () => {
    expect(
      evaluate({
        definition,
        layers: {
          layer_checkout: {
            salt: 4242,
            allocations: {
              exp_checkout: [[0, 368], 310],
              exp_other: [[369, 999]],
            },
          },
        },
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toEqual(notInLayer);
  });

  it('enrolls a unit in at most one experiment of the layer', () => {
    const otherDefinition = {
      ...definition,
      experiment: { ...experiment, id: 'exp_other' },
    } satisfies Packed.FlagDefinition;

    expect(
      bulkEvaluate(
        {
          checkout: { definition },
          other: { definition: otherDefinition },
        },
        {
          environment: 'production',
          entities: { user: { key: 'user_123' } },
          layers: {
            layer_checkout: {
              salt: 4242,
              allocations: {
                exp_checkout: [[300, 399]],
                exp_other: [
                  [0, 299],
                  [400, 999],
                ],
              },
            },
          },
        },
      ),
    ).toEqual({
      checkout: treatment,
      other: {
        ...notInLayer,
        experiment: { ...notInLayer.experiment, id: 'exp_other' },
      },
    });
  });

  it('serves control as not-enrolled when the unit is missing', () => {
    expect(
      evaluate({
        definition,
        layers,
        environment: 'production',
        entities: { user: {} },
      }),
    ).toEqual({
      ...notInLayer,
      experiment: {
        ...notInLayer.experiment,
        assignmentReason: 'not-enrolled',
      },
    });
  });

  it.each<{
    caseName: string;
    rampPercentage: number;
    slots: unknown;
    expected: typeof treatment;
  }>([
    {
      caseName: 'enrolls an owned slot at ramp 0',
      rampPercentage: 0,
      slots: [[0, 999]],
      expected: {
        ...treatment,
        experiment: { ...treatment.experiment, rampPercentage: 0 },
      },
    },
    {
      caseName: 'does not enroll a slot that is not owned at ramp 100',
      rampPercentage: 100,
      slots: [],
      expected: notInLayer,
    },
  ])('ignores the ramp in a layer: $caseName', ({
    rampPercentage,
    slots,
    expected,
  }) => {
    expect(
      evaluate({
        definition: withExperiment({ rampPercentage }),
        layers: makeLayers(slots),
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toEqual(expected);
  });

  it.each<{ caseName: string; layersValue: unknown }>([
    { caseName: 'the layers are missing', layersValue: undefined },
    { caseName: 'the layers are null', layersValue: null },
    { caseName: 'the layers are an array', layersValue: [] },
    {
      caseName: 'the layer ID is unknown',
      layersValue: {
        layer_other: {
          salt: 4242,
          allocations: { exp_checkout: [[0, 999]] },
        },
      },
    },
    {
      caseName: 'the layer is inherited',
      layersValue: Object.create({
        layer_checkout: {
          salt: 4242,
          allocations: { exp_checkout: [[0, 999]] },
        },
      }),
    },
    { caseName: 'the layer is null', layersValue: { layer_checkout: null } },
    {
      caseName: 'the layer is a string',
      layersValue: { layer_checkout: 'layer_checkout' },
    },
    {
      caseName: 'the salt is missing',
      layersValue: {
        layer_checkout: { allocations: { exp_checkout: [[0, 999]] } },
      },
    },
    {
      caseName: 'the salt is a string',
      layersValue: {
        layer_checkout: {
          salt: '4242',
          allocations: { exp_checkout: [[0, 999]] },
        },
      },
    },
    {
      caseName: 'the salt is NaN',
      layersValue: {
        layer_checkout: {
          salt: Number.NaN,
          allocations: { exp_checkout: [[0, 999]] },
        },
      },
    },
    {
      caseName: 'the salt is not an integer',
      layersValue: {
        layer_checkout: {
          salt: 4242.5,
          allocations: { exp_checkout: [[0, 999]] },
        },
      },
    },
    {
      caseName: 'the allocations are missing',
      layersValue: { layer_checkout: { salt: 4242 } },
    },
    {
      caseName: 'the allocations are null',
      layersValue: { layer_checkout: { salt: 4242, allocations: null } },
    },
    {
      caseName: 'the allocations are an array',
      layersValue: {
        layer_checkout: { salt: 4242, allocations: [[0, 999]] },
      },
    },
    {
      caseName: 'the experiment has no allocation',
      layersValue: {
        layer_checkout: {
          salt: 4242,
          allocations: { exp_other: [[0, 999]] },
        },
      },
    },
    {
      caseName: 'the allocation is inherited',
      layersValue: {
        layer_checkout: {
          salt: 4242,
          allocations: Object.create({ exp_checkout: [[0, 999]] }),
        },
      },
    },
  ])('fails closed as not-in-layer when $caseName', ({ layersValue }) => {
    expect(
      evaluate({
        definition,
        layers: layersValue as Layers,
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toEqual(notInLayer);
  });

  it.each<{ caseName: string; slots: unknown }>([
    { caseName: 'the slot list is missing', slots: undefined },
    { caseName: 'the slot list is an object', slots: { 0: [0, 999] } },
    { caseName: 'a slot is a string', slots: [[0, 999], '369'] },
    { caseName: 'a slot is null', slots: [[0, 999], null] },
    { caseName: 'a slot is not an integer', slots: [[0, 999], 369.5] },
    { caseName: 'a slot is negative', slots: [[0, 999], -1] },
    { caseName: 'a slot is above 999', slots: [[0, 999], 1000] },
    { caseName: 'a range has one entry', slots: [[369]] },
    { caseName: 'a range has three entries', slots: [[0, 500, 999]] },
    { caseName: 'a range is reversed', slots: [[999, 0]] },
    { caseName: 'a range has a string end', slots: [[0, '999']] },
    { caseName: 'a range ends above 999', slots: [[0, 1000]] },
    { caseName: 'a range is nested', slots: [[0, [1, 999]]] },
  ])('fails closed as not-in-layer when $caseName', ({ slots }) => {
    expect(
      evaluate({
        definition,
        layers: makeLayers(slots),
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toEqual(notInLayer);
  });

  it.each<{ caseName: string; layerId: unknown }>([
    { caseName: 'the layer ID is a number', layerId: 1 },
    { caseName: 'the layer ID is null', layerId: null },
    {
      caseName: 'the layer ID is an object',
      layerId: { id: 'layer_checkout' },
    },
  ])('fails closed as not-in-layer without a layer ID when $caseName', ({
    layerId,
  }) => {
    const result = evaluate({
      definition: withExperiment({ layerId }),
      layers,
      environment: 'production',
      entities: { user: { key: 'user_123' } },
    });

    expect(result).toEqual({
      ...notInLayer,
      experiment: { ...notInLayer.experiment, layerId: undefined },
    });
    expect(result.experiment).not.toHaveProperty('layerId');
  });

  it('ignores unknown fields', () => {
    expect(
      evaluate({
        definition: withExperiment({ futureExperimentField: true }),
        layers: {
          layer_checkout: {
            salt: 4242,
            allocations: { exp_checkout: [369], exp_other: [[0, 999]] },
            reservedSlots: [[0, 999]],
            version: 2,
          },
        } as Layers,
        environment: 'production',
        entities: { user: { key: 'user_123' } },
      }),
    ).toEqual(treatment);
  });

  it('sets the layer ID when another outcome serves the value', () => {
    expect(
      evaluate({
        definition,
        layers,
        environment: 'production',
        entities: { user: { key: 'user_123', country: 'US' } },
      }),
    ).toEqual({
      ...notInLayer,
      reason: ResolutionReason.RULE_MATCH,
      outcomeType: OutcomeType.VALUE,
      experiment: { ...notInLayer.experiment, assignmentReason: 'variant' },
    });
  });

  it.each<{
    caseName: string;
    entities: Record<string, unknown>;
    value: string;
    assignmentReason: string;
  }>([
    {
      caseName: 'enrolls a unit at ramp 100',
      entities: { user: { key: 'user_123' } },
      value: 'treatment',
      assignmentReason: 'experiment',
    },
    {
      caseName: 'does not enroll a missing unit',
      entities: { user: {} },
      value: 'control',
      assignmentReason: 'not-enrolled',
    },
  ])('keeps the ramp check without a layer: $caseName', ({
    entities,
    value,
    assignmentReason,
  }) => {
    const result = evaluate({
      definition: withExperiment({ layerId: undefined }),
      layers: makeLayers([]),
      environment: 'production',
      entities,
    });

    expect(result).toMatchObject({ value, experiment: { assignmentReason } });
    expect(result.experiment).not.toHaveProperty('layerId');
  });

  it('serves control as not-enrolled at ramp 0 without a layer', () => {
    const result = evaluate({
      definition: withExperiment({ layerId: undefined, rampPercentage: 0 }),
      layers,
      environment: 'production',
      entities: { user: { key: 'user_123' } },
    });

    expect(result).toEqual({
      ...notInLayer,
      experiment: {
        ...notInLayer.experiment,
        rampPercentage: 0,
        layerId: undefined,
        assignmentReason: 'not-enrolled',
      },
    });
    expect(result.experiment).not.toHaveProperty('layerId');
  });
});

describe('bulkEvaluate', () => {
  it('evaluates multiple flags against shared entities, segments, and environment', () => {
    const activeDef: Packed.FlagDefinition = {
      environments: { production: { fallthrough: 1 } },
      variants: [false, true],
    };
    const pausedDef: Packed.FlagDefinition = {
      environments: { production: 0 },
      variants: [false, true],
    };
    const ruleDef: Packed.FlagDefinition = {
      environments: {
        production: {
          rules: [
            {
              conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
              outcome: 1,
            },
          ],
          fallthrough: 0,
        },
      },
      variants: [false, true],
    };

    expect(
      bulkEvaluate(
        {
          active: { definition: activeDef },
          paused: { definition: pausedDef },
          ruled: { definition: ruleDef },
        },
        {
          environment: 'production',
          entities: { user: { name: 'Joe' } },
        },
      ),
    ).toEqual({
      active: {
        value: true,
        variantId: null,
        reason: ResolutionReason.FALLTHROUGH,
        outcomeType: OutcomeType.VALUE,
      },
      paused: {
        value: false,
        variantId: null,
        reason: ResolutionReason.PAUSED,
        outcomeType: OutcomeType.VALUE,
      },
      ruled: {
        value: true,
        variantId: null,
        reason: ResolutionReason.RULE_MATCH,
        outcomeType: OutcomeType.VALUE,
      },
    });
  });

  it('returns per-flag defaultValue on error', () => {
    const definition: Packed.FlagDefinition = {
      environments: { production: 0 },
      variants: [false, true],
    };

    const results = bulkEvaluate(
      {
        a: { definition, defaultValue: true },
        b: { definition, defaultValue: false },
      },
      { environment: 'this-env-does-not-exist', entities: {} },
    );

    expect(results.a).toEqual({
      value: true,
      variantId: null,
      reason: ResolutionReason.ERROR,
      errorMessage: 'Could not find envConfig for "this-env-does-not-exist"',
    });
    expect(results.b).toEqual({
      value: false,
      variantId: null,
      reason: ResolutionReason.ERROR,
      errorMessage: 'Could not find envConfig for "this-env-does-not-exist"',
    });
  });

  it('shares segments across flags', () => {
    const definition: Packed.FlagDefinition = {
      environments: {
        production: {
          rules: [
            {
              conditions: [['segment', Comparator.EQ, 'segment1']],
              outcome: 1,
            },
          ],
          fallthrough: 0,
        },
      },
      variants: [false, true],
    };

    const results = bulkEvaluate(
      {
        a: { definition },
        b: { definition },
      },
      {
        environment: 'production',
        entities: { user: { name: 'Joe' } },
        segments: {
          segment1: {
            rules: [
              {
                conditions: [[['user', 'name'], Comparator.EQ, 'Joe']],
                outcome: 1,
              },
            ],
          },
        },
      },
    );

    const expected: EvaluationResult<boolean> = {
      value: true,
      variantId: null,
      reason: ResolutionReason.RULE_MATCH,
      outcomeType: OutcomeType.VALUE,
    };
    expect(results.a).toEqual(expected);
    expect(results.b).toEqual(expected);
  });

  it('returns an empty object when no flags are provided', () => {
    expect(bulkEvaluate({}, { environment: 'production' })).toEqual({});
  });
});
