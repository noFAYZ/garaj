import { describe, expect, it } from 'vitest';
import { shapeAnswer, sourcesOf } from './answer';

describe('co-driver answers', () => {
  it('keeps prose and turns "- Label: value" runs into one table, in order', () => {
    expect(
      shapeAnswer(
        'You spent **$412.10** this month.\n\n- Fuel: $310.00\n- Service: $102.10\nMost of it was fuel.',
      ),
    ).toEqual([
      { kind: 'text', text: 'You spent $412.10 this month.' },
      {
        kind: 'table',
        rows: [
          { label: 'Fuel', value: '$310.00' },
          { label: 'Service', value: '$102.10' },
        ],
      },
      { kind: 'text', text: 'Most of it was fuel.' },
    ]);
  });

  it('leaves a bullet without a value as prose', () => {
    expect(shapeAnswer('- Nothing is due')).toEqual([{ kind: 'text', text: '- Nothing is due' }]);
  });

  it('names each record once and skips the proposing tools', () => {
    expect(
      sourcesOf([
        { tool: 'list_vehicles' },
        { tool: 'get_vehicle_costs' },
        { tool: 'list_vehicles' },
        { tool: 'propose_plan' },
      ]),
    ).toEqual(['vehicles', 'costs']);
  });
});
