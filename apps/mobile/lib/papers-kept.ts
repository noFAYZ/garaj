/**
 * Papers opened once, kept for reading with no signal: the insurance certificate at the roadside,
 * the registration at a checkpoint in a valley. A PDF is kept as its file; a picture is kept by
 * expo-image's own disk cache under a stable key, so only where it came from is noted here.
 *
 * ponytail: every paper opened is kept until the account leaves this phone. A per-vehicle cap or
 * least-recently-opened eviction if a garage's manuals start to fill phones.
 */

// The path-and-string API; SDK 54 moved it under `legacy` when it made the File/Directory one default.
import * as FileSystem from 'expo-file-system/legacy';

const DIRECTORY = `${FileSystem.documentDirectory}papers/`;
const noteOf = (id: string) => `${DIRECTORY}${id}.json`;

/** Where a paper's PDF is kept. */
export const paperFile = (id: string) => `${DIRECTORY}${id}.pdf`;

export type KeptPaper =
  | { readonly kind: 'pdf'; readonly filename: string; readonly file: string }
  | { readonly kind: 'image'; readonly filename: string; readonly url: string };

export async function paperDirectory(): Promise<string> {
  const info = await FileSystem.getInfoAsync(DIRECTORY);
  if (!info.exists) await FileSystem.makeDirectoryAsync(DIRECTORY, { intermediates: true });
  return DIRECTORY;
}

/** The paper as kept on this phone, or null when it never was (or its file has gone). */
export async function keptPaper(id: string): Promise<KeptPaper | null> {
  try {
    const note = noteOf(id);
    if (!(await FileSystem.getInfoAsync(note)).exists) return null;
    const paper = JSON.parse(await FileSystem.readAsStringAsync(note)) as
      { kind: 'pdf'; filename: string } | { kind: 'image'; filename: string; url: string };
    if (paper.kind === 'image') return paper;
    const file = paperFile(id);
    return (await FileSystem.getInfoAsync(file)).exists ? { ...paper, file } : null;
  } catch {
    return null;
  }
}

/** Notes a paper as kept: its PDF already written to `paperFile`, or a picture's link. */
export async function keepPaper(
  id: string,
  paper: { kind: 'pdf'; filename: string } | { kind: 'image'; filename: string; url: string },
): Promise<void> {
  await paperDirectory();
  await FileSystem.writeAsStringAsync(noteOf(id), JSON.stringify(paper));
}

/** Every kept paper, gone: the account they belong to has left this phone. */
export async function forgetPapers(): Promise<void> {
  await FileSystem.deleteAsync(DIRECTORY, { idempotent: true }).catch(() => undefined);
}
