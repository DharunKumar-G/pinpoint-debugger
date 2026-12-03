/**
 * The first broken dependency in a subset, as "deps:<consumer><-<producer>", or undefined when every
 * step's producers are present. Checks steps in the given order and producers in listed order.
 */
export function violatesDeps(
  stepIds: readonly string[],
  deps: Record<string, string[]>,
): string | undefined {
  const present = new Set(stepIds);
  for (const consumer of stepIds) {
    for (const producer of deps[consumer] ?? []) {
      if (!present.has(producer)) return `deps:${consumer}<-${producer}`;
    }
  }
  return undefined;
}
