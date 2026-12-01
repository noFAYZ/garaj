/**
 * A co-driver's answer, shaped for the chat (user, 2026-12-01: "clean tables"). The server asks the
 * model for a sentence or two, then "- Label: value" lines for a breakdown (AI_SYSTEM_PROMPT), so
 * a run of those lines becomes a table and everything else stays prose, in the order written.
 */

export interface Row {
  readonly label: string;
  readonly value: string;
}

export type Block =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'table'; readonly rows: readonly Row[] };

const ROW = /^[-•*]\s+(.+?):\s+(.+)$/;

export function shapeAnswer(answer: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of answer.replace(/\*\*/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const row = ROW.exec(line);
    const last = blocks.at(-1);
    if (row) {
      const next = { label: row[1]!.trim(), value: row[2]!.trim() };
      if (last?.kind === 'table')
        blocks[blocks.length - 1] = { kind: 'table', rows: [...last.rows, next] };
      else blocks.push({ kind: 'table', rows: [next] });
    } else if (last?.kind === 'text') {
      blocks[blocks.length - 1] = { kind: 'text', text: `${last.text}\n${line}` };
    } else {
      blocks.push({ kind: 'text', text: line });
    }
  }
  return blocks;
}

/** The records an answer was read from, in a person's words; the proposing tools are not records. */
const RECORDS: Record<string, string> = {
  get_attention_required: 'what’s due',
  get_vehicle_costs: 'costs',
  get_vehicle_profile: 'profile',
  get_vehicle_timeline: 'timeline',
  list_garages: 'garages',
  list_vehicles: 'vehicles',
};

export function sourcesOf(sources: readonly { tool: string }[]): string[] {
  return [...new Set(sources.map((source) => RECORDS[source.tool]).filter(Boolean) as string[])];
}
