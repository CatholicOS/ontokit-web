import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { isMainThread } from 'node:worker_threads';

const fixtureUrl = new URL('../../e2e/fixtures/run.ts', import.meta.url).href;

if (isMainThread) register(import.meta.url);

// The profile tests import the same fixture as Playwright, including on Node
// builds without native TypeScript support. Leave all other modules to Node.
export async function load(url, context, nextLoad) {
  if (url !== fixtureUrl) return nextLoad(url, context);

  const {default: ts} = await import('typescript');
  const {outputText} = ts.transpileModule(await readFile(new URL(url), 'utf8'), {
    fileName: 'run.ts',
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
  });
  return {format: 'module', source: outputText, shortCircuit: true};
}
