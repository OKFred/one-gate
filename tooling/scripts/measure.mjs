import { execFileSync } from 'node:child_process';
function git(...args) {
  return execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
}
function count(ref) {
  const hash = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
  const files = git('ls-tree', '-r', '-z', hash, '--', 'apps', 'packages')
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [meta, path] = entry.split('\t');
      return { blob: meta.split(' ')[2], path };
    })
    .filter(
      ({ path }) =>
        /\.(?:[cm]?[jt]sx?|html|css)$/.test(path) &&
        !/(?:^|\/)(?:__tests__|__fixtures__|generated|fixtures|tests)(?:\/|$)|\.(?:spec|test)\.|\.d\.ts$|\/doc\/(?:swagger-ui.*|index\.html)$|\/initRegion\.ts$|\/permission\/codes\.ts$/.test(
          path,
        ),
    );
  const bytes = execFileSync('git', ['cat-file', '--batch'], {
    input: files.map((f) => f.blob + '\n').join(''),
    maxBuffer: 64 * 1024 * 1024,
  });
  let pos = 0,
    lines = 0;
  for (const { blob } of files) {
    const end = bytes.indexOf(10, pos);
    const [id, kind, size] = bytes.toString('utf8', pos, end).split(' ');
    if (id !== blob || kind !== 'blob') throw Error('Invalid git object');
    pos = end + 1;
    const content = bytes.subarray(pos, pos + Number(size));
    lines +=
      content.toString('utf8').split('\n').length -
      1 +
      Number(content.length > 0 && content.at(-1) !== 10);
    pos += Number(size) + 1;
  }
  return { hash, files: files.length, lines };
}
const before = count(process.argv[2] ?? '265c880ca1b7648850b1d097eed1e9163df49203');
const after = count(process.argv[3] ?? 'HEAD');
console.log(
  JSON.stringify(
    {
      before,
      after,
      netReduction: before.lines - after.lines,
      percent: Number((100 * (1 - after.lines / before.lines)).toFixed(2)),
    },
    null,
    2,
  ),
);
