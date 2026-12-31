import { openApi } from '../packages/contracts/catalog.ts';
import { writeFile } from 'node:fs/promises';
import { compose } from '../packages/foundation/compose.ts';
const [input, output, spec] = process.argv.slice(2);
if (!input || !output || process.argv.length > 5) {
  console.error('Usage: pnpm compose <assembly.json> <new-project.json> [openapi.json]');
  process.exitCode = 2;
} else {
  try {
    const project = await compose(input);
    await writeFile(output, JSON.stringify(project, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    if (spec)
      await writeFile(spec, JSON.stringify(openApi(project), null, 2) + '\n', { flag: 'wx' });
    console.log('Project', project.project, 'with', project.routes.length, 'APIs');
  } catch (error) {
    console.error(
      error instanceof Error && 'code' in error && error.code === 'EEXIST'
        ? 'Output already exists'
        : 'Check modules, service origins, paths and output directory',
    );
    process.exitCode = 1;
  }
}
