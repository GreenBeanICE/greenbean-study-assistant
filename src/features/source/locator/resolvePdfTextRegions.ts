import type { SourceRegion } from "../../../types/section";
import type { PdfTextRun } from "../types";

interface NormalizedTextIndex {
  text: string;
  runIndexes: number[];
}

function appendNormalizedCharacter(
  output: string[],
  runIndexes: number[],
  value: string,
  runIndex: number,
): void {
  const normalized = value.normalize("NFC").toLocaleLowerCase();
  for (const character of normalized) {
    if (/\s/u.test(character)) {
      if (output.length > 0 && output[output.length - 1] !== " ") {
        output.push(" ");
        runIndexes.push(runIndex);
      }
    } else {
      output.push(character);
      runIndexes.push(runIndex);
    }
  }
}

function normalizeRuns(textRuns: PdfTextRun[]): NormalizedTextIndex {
  const output: string[] = [];
  const runIndexes: number[] = [];
  textRuns.forEach((run, runIndex) => {
    for (const character of run.text) {
      appendNormalizedCharacter(output, runIndexes, character, runIndex);
    }
  });
  if (output[output.length - 1] === " ") {
    output.pop();
    runIndexes.pop();
  }
  return { text: output.join(""), runIndexes };
}

function normalizeNeedle(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase().replace(/\s+/gu, " ").trim();
}

export function resolvePdfTextRegions(
  sourceText: string,
  textRuns: PdfTextRun[],
  preferredStart?: number,
): SourceRegion[] {
  const needle = normalizeNeedle(sourceText);
  if (!needle || textRuns.length === 0) return [];

  const normalized = normalizeRuns(textRuns);
  const matchStarts: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= normalized.text.length - needle.length) {
    const candidate = normalized.text.indexOf(needle, searchFrom);
    if (candidate < 0) break;
    matchStarts.push(candidate);
    searchFrom = candidate + 1;
  }
  const matchStart = typeof preferredStart === "number" && matchStarts.length > 1
    ? matchStarts.reduce((closest, candidate) =>
        Math.abs(candidate - preferredStart) < Math.abs(closest - preferredStart)
          ? candidate
          : closest,
      )
    : matchStarts[0] ?? -1;
  if (matchStart < 0) return [];

  const matchEnd = matchStart + needle.length;
  const matchedRunIndexes = new Set(normalized.runIndexes.slice(matchStart, matchEnd));
  return textRuns
    .filter((_, runIndex) => matchedRunIndexes.has(runIndex))
    .map((run) => run.region);
}
