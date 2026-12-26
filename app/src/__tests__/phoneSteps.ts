import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import type { AssemblableBlock } from '@/lib/promptUtils';

interface StepsModule {
  promptSection: (blocks: readonly AssemblableBlock[]) => string;
}

/** The extension's Interactive Steps module, which the phone page carries as a generated copy. */
export function loadStepsModule(): StepsModule {
  const source = readFileSync(resolve(process.cwd(), '../extension/shared/interactive-steps.js'), 'utf8');
  const sandbox: { SBInteractiveSteps?: StepsModule } = {};
  runInNewContext(source, sandbox);
  if (!sandbox.SBInteractiveSteps) throw new Error('interactive-steps.js did not load');
  return sandbox.SBInteractiveSteps;
}
