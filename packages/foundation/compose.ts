import { readFile, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  catalog,
  checkOrigin,
  identifier,
  label,
  object,
  safePath,
  type Project,
  type Route,
} from '../contracts/catalog.ts';

async function read(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

/** Read only the manifests explicitly installed for this project. Manifests are data, never executable hooks. */
export async function compose(pathToAssemblyFile: string): Promise<Project> {
  const base = dirname(await realpath(pathToAssemblyFile));
  const assembly = await read(pathToAssemblyFile);
  if (!object(assembly) || !Array.isArray(assembly.modules))
    throw new Error('Expected an assembly with modules');
  const modules = new Set<string>();
  const endpoints = new Set<string>();
  const routes: Route[] = [];
  for (const entry of assembly.modules) {
    if (
      !object(entry) ||
      typeof entry.module !== 'string' ||
      !identifier.test(entry.module) ||
      modules.has(entry.module)
    )
      throw new Error('Invalid or duplicate module');
    const id = entry.module;
    modules.add(id);
    const origin = checkOrigin(entry.origin);
    const path = resolve(base, 'modules', id + '.json');
    if ((await realpath(path)) !== path) throw new Error('Module links are not allowed');
    const spec = await read(path);
    if (
      !object(spec) ||
      spec.id !== id ||
      !label(spec.name) ||
      !Array.isArray(spec.actions) ||
      !spec.actions.length
    )
      throw new Error('Invalid module manifest');
    for (const action of spec.actions) {
      if (
        !object(action) ||
        typeof action.id !== 'string' ||
        !identifier.test(action.id) ||
        !label(action.name) ||
        !safePath(action.path) ||
        (action.method !== 'GET' && action.method !== 'POST')
      )
        throw new Error('Invalid module action');
      const url = origin + action.path;
      const endpoint = action.method + ' ' + url;
      if (endpoints.has(endpoint)) throw new Error('Ambiguous endpoint');
      endpoints.add(endpoint);
      routes.push({ id: id + '.' + action.id, name: action.name, method: action.method, url });
    }
  }
  return catalog({ project: assembly.project, routes });
}
