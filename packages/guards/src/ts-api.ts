// The one place in the guards that loads the TypeScript compiler API. typescript@7 (native) is
// the type checker, but its JS API is unstable, so analysis uses typescript@6 under the npm alias
// typescript-api (registry entry api-hallucination).
type TypeScript = typeof import('typescript-api');

let loaded: Promise<TypeScript> | undefined;

export function loadTypeScript(): Promise<TypeScript> {
  loaded ??= import('typescript-api').then((module) => module.default);
  return loaded;
}
