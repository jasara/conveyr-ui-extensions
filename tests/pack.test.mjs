import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { createTestHost } from '../dist/sdk/node/testing.js';
import { limits, pack, ReleaseError, targets, validateManifest } from '../dist/sdk/node/pack.js';

const run = promisify(execFile);
const cli = 'dist/sdk/node/cli.js';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const sources = {
    ts: `import { Alert, defineExtension } from '@prepbusiness/ui-extensions';
declare const label: string;
defineExtension('dashboard', () => () => [Alert({ id: 'alert', title: label, description: 'Dashboard', tone: 'info' })]);`,
    tsx: `import { Card, defineExtension } from '@prepbusiness/ui-extensions';
defineExtension('order.details', ({ order }) => () => <Card id="card" title={order ? order.orderId : 'None'} />);`,
    js: `import { Alert, definePartnerExtension } from '@prepbusiness/ui-extensions';
definePartnerExtension(() => () => [Alert({ id: 'alert', title: 'Plain', description: 'Plain', tone: 'info' })]);`,
};

// Fixtures live inside the repository so the SDK resolves through tsconfig.json paths.
async function fixture(context, extensions, files = {}) {
    const directory = await mkdtemp('dist/test-pack-');
    context.after(() => rm(directory, { recursive: true, force: true }));
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ version: '1.2.3', protocol_version: 1, extensions }));
    for (const [name, contents] of Object.entries(files)) {
        await mkdir(join(directory, name, '..'), { recursive: true });
        await writeFile(join(directory, name), contents);
    }

    return directory;
}

test('packs every target from .ts, .tsx and .js entries with the CLI', async (context) => {
    const kinds = ['ts', 'tsx', 'js'];
    const extensions = targets.map((target, index) => ({ target, entry: `entry-${index}.js` }));
    const files = Object.fromEntries(targets.map((_, index) => {
        const kind = kinds[index % 3];
        const name = index === 3 ? `entry-${index}/index.${kind}` : `entry-${index}.${kind}`;

        return [name, sources[kind]];
    }));
    const directory = await fixture(context, extensions, files);
    const out = join(directory, 'out');

    const { stdout } = await run(process.execPath, [cli, 'pack', '--manifest', join(directory, 'manifest.json'), '--out', out, '--archive', 'release.zip', '--define', 'label="Hello"']);

    const zip = await readFile(join(out, 'release.zip'));
    const archive = unzipSync(zip);
    assert.deepEqual(Object.keys(archive).sort(), ['manifest.json', ...extensions.map(({ entry }) => entry)].sort());
    assert.deepEqual(Buffer.from(archive['manifest.json']), await readFile(join(directory, 'manifest.json')));
    assert.match(stdout, new RegExp(`^${sha256(zip)}  .*release\\.zip \\(${zip.byteLength} bytes\\)$`, 'm'));
    for (const name of Object.keys(archive)) {
        assert.match(stdout, new RegExp(`^${sha256(archive[name])}  ${name.replace('.', '\\.')} \\(${archive[name].byteLength} bytes\\)$`, 'm'));
    }

    // Each entry is a self-contained classic worker: no module syntax or unresolved imports.
    for (const { entry } of extensions) {
        const code = new TextDecoder().decode(archive[entry]);
        assert.deepEqual(Buffer.from(archive[entry]), await readFile(join(out, entry)));
        assert.doesNotMatch(code, /\bimport\s*[{("']|\bexport\s|require\(/);
    }

    const dashboard = await createTestHost({ contents: new TextDecoder().decode(archive['entry-0.js']), loader: 'js' });
    await dashboard.start();
    assert.equal(dashboard.props('alert').title, 'Hello');

    const order = await createTestHost({ contents: new TextDecoder().decode(archive['entry-1.js']), loader: 'js' });
    await order.start({ order: { id: 1, orderId: 'ORD-1', status: 'open' } });
    assert.equal(order.props('card').title, 'ORD-1');
});

test('the default manifest and output paths are relative to the working directory', async (context) => {
    const directory = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'src/main.ts': sources.ts });
    const { stdout } = await run(process.execPath, ['../../' + cli, 'pack', '--source', 'main.js=src/main.ts', '--define', 'label="x"', '--no-minify'], { cwd: directory });

    assert.match(stdout, /dist\/extension\.zip/);
    const archive = unzipSync(await readFile(join(directory, 'dist/extension.zip')));
    assert.deepEqual(Object.keys(archive).sort(), ['main.js', 'manifest.json']);
    assert.match(new TextDecoder().decode(archive['main.js']), /\n {2}/);
});

test('validates the manifest', () => {
    const valid = { version: '10.0.12', protocol_version: 1, extensions: [{ target: 'app.settings', entry: 'settings.js' }] };
    assert.equal(validateManifest(valid), valid);
    const shared = { ...valid, extensions: [{ target: 'dashboard', entry: 'a.js' }, { target: 'orders.index', entry: 'a.js' }] };
    assert.equal(validateManifest(shared), shared);
    const longest = { ...valid, version: `${'1'.repeat(15)}.${'2'.repeat(7)}.${'3'.repeat(8)}`, extensions: [{ target: 'dashboard', entry: 'a' + '_'.repeat(119) + '.js' }] };
    assert.equal(validateManifest(longest), longest);

    const invalid = [
        [[], /JSON object/],
        [{ ...valid, protocol_version: 2 }, /protocol_version must be 1/],
        [{ ...valid, protocol_version: undefined }, /protocol_version must be 1/],
        [{ ...valid, version: '1.0' }, /x\.y\.z/],
        [{ ...valid, version: '01.0.0' }, /x\.y\.z/],
        [{ ...valid, version: '1.0.0-beta.1' }, /x\.y\.z/],
        [{ ...valid, version: '1.0.0+build.5' }, /x\.y\.z/],
        [{ ...valid, version: `${longest.version}4` }, /at most 32/],
        [{ ...valid, name: 'Listings' }, /unsupported key name/],
        [{ ...valid, extensions: [{ target: 'dashboard', entry: 'a.js', title: 'A' }] }, /Extension 1 has an unsupported key title/],
        [{ ...valid, extensions: [{ target: 'dashboard', entry: 'a' + '_'.repeat(120) + '.js' }] }, /archive root/],
        [{ ...valid, extensions: [{ target: 'dashboard', entry: '_a.js' }] }, /archive root/],
        [{ ...valid, extensions: [{ target: 'dashboard', entry: 'a.b.js' }] }, /archive root/],
        [{ ...valid, extensions: [] }, /at least one/],
        [{ ...valid, extensions: ['settings.js'] }, /must be an object/],
        [{ ...valid, extensions: [{ target: 'listing.index', entry: 'a.js' }] }, /unknown target/],
        [{ ...valid, extensions: [{ target: 'dashboard', entry: 'a.js' }, { target: 'dashboard', entry: 'b.js' }] }, /more than once/],
        [{ ...valid, extensions: [{ target: 'dashboard', entry: 'src/a.js' }] }, /archive root/],
        [{ ...valid, extensions: [{ target: 'dashboard', entry: 'a.ts' }] }, /archive root/],
    ];
    for (const [manifest, message] of invalid) {
        assert.throws(() => validateManifest(manifest), error => error instanceof ReleaseError && message.test(error.message));
    }
    assert.equal(targets.length, 9);
});

test('rejects missing, ambiguous and unknown sources', async (context) => {
    const missing = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }]);
    await assert.rejects(pack({ manifest: join(missing, 'manifest.json'), outDir: join(missing, 'out') }), /No source found for main\.js/);
    await assert.rejects(pack({ manifest: join(missing, 'manifest.json'), outDir: join(missing, 'out'), sources: { 'other.js': 'x.ts' } }), /no entry named other\.js/);

    const ambiguous = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'main.ts': sources.ts, 'main.js': sources.js });
    await assert.rejects(pack({ manifest: join(ambiguous, 'manifest.json'), outDir: join(ambiguous, 'out') }), /Several sources match main\.js/);
});

test('refuses outputs that would overwrite the manifest or a source', async (context) => {
    const directory = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'main.js': sources.js });
    const manifest = join(directory, 'manifest.json');
    const before = await readFile(join(directory, 'main.js'), 'utf8');

    await assert.rejects(pack({ manifest, outDir: directory }), /would overwrite .*main\.js/);
    await assert.rejects(pack({ manifest, outDir: join(directory, 'out'), archive: '../manifest.json' }), /archive name \.\.\/manifest\.json/);
    await assert.rejects(pack({ manifest, outDir: join(directory, 'out'), archive: 'main.js' }), /archive name main\.js must be a \.zip/);
    await assert.rejects(pack({ manifest, outDir: directory, archive: 'manifest.json', sources: { 'main.js': join(directory, 'main.js') } }), /archive name manifest\.json/);
    await assert.rejects(pack({ manifest, outDir: directory, archive: 'tsconfig.json', sources: { 'main.js': join(directory, 'main.js') } }), /archive name tsconfig\.json/);
    await assert.rejects(pack({ manifest, outDir: join(directory, 'out'), archive: '.zip' }), /archive name \.zip/);

    assert.equal(await readFile(join(directory, 'main.js'), 'utf8'), before);
    assert.equal(JSON.parse(await readFile(manifest, 'utf8')).version, '1.2.3');
});

test('refuses outputs that name an input or another output through another path', async (context) => {
    const helper = `export const title = 'Helper';`;
    const main = `import { Alert, definePartnerExtension } from '@prepbusiness/ui-extensions';
import { title } from './helper.js';
definePartnerExtension(() => () => [Alert({ id: 'alert', title, description: 'Main', tone: 'info' })]);`;
    const directory = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'src/entry.js': main, 'src/helper.js': helper });
    const manifest = join(directory, 'manifest.json');
    const source = join(directory, 'src', 'entry.js');
    const options = { manifest, sources: { 'main.js': source } };

    // An entry output would replace a module the entry imports.
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ version: '1.2.3', protocol_version: 1, extensions: [{ target: 'dashboard', entry: 'helper.js' }] }));
    await assert.rejects(pack({ manifest, outDir: join(directory, 'src'), sources: { 'helper.js': source } }), /would overwrite .*helper\.js/);
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({ version: '1.2.3', protocol_version: 1, extensions: [{ target: 'dashboard', entry: 'main.js' }] }));

    // A tsconfig.json passed to the bundler is protected although esbuild's metafile omits it.
    const config = join(directory, 'config');
    await mkdir(config);
    const settings = JSON.stringify({ extends: resolve('tsconfig.json') });
    await writeFile(join(config, 'tsconfig.json'), settings);
    await symlink(resolve(config, 'tsconfig.json'), join(config, 'main.js'));
    await assert.rejects(pack({ ...options, outDir: config, tsconfig: join(config, 'tsconfig.json') }), /would overwrite .*main\.js/);
    assert.equal(await readFile(join(config, 'tsconfig.json'), 'utf8'), settings);

    // A tsconfig.json that esbuild discovers beside the entry is protected although esbuild's metafile omits it.
    const discovered = join(directory, 'discovered');
    await mkdir(join(discovered, 'out'), { recursive: true });
    await writeFile(join(discovered, 'main.js'), main.replace('./helper.js', '../src/helper.js'));
    await writeFile(join(discovered, 'out', 'main.js'), settings);
    await symlink(resolve(discovered, 'out', 'main.js'), join(discovered, 'tsconfig.json'));
    await assert.rejects(pack({ manifest, outDir: join(discovered, 'out'), sources: { 'main.js': join(discovered, 'main.js') } }), /would overwrite .*main\.js/);
    assert.equal(await readFile(join(discovered, 'out', 'main.js'), 'utf8'), settings);

    // A symlinked output resolves to the entry source or the manifest.
    const linked = join(directory, 'linked');
    await mkdir(linked);
    await symlink(resolve(source), join(linked, 'main.js'));
    await assert.rejects(pack({ ...options, outDir: linked }), /would overwrite .*main\.js/);

    const aliased = join(directory, 'aliased');
    await mkdir(aliased);
    await symlink(resolve(manifest), join(aliased, 'extension.zip'));
    await assert.rejects(pack({ ...options, outDir: aliased }), /would overwrite .*extension\.zip/);

    // One output names another emitted output, as A.js does a.js on a case-insensitive file system.
    const two = await fixture(context, [{ target: 'dashboard', entry: 'a.js' }, { target: 'orders.index', entry: 'b.js' }], { 'a.js': sources.js, 'b.js': sources.js });
    const alias = join(two, 'alias');
    await mkdir(alias);
    await symlink('a.js', join(alias, 'b.js'));
    await assert.rejects(pack({ manifest: join(two, 'manifest.json'), outDir: alias }), /would overwrite .*b\.js/);
    assert.match(await readFile(join(alias, 'a.js'), 'utf8'), /Plain/);

    assert.equal(await readFile(source, 'utf8'), main);
    assert.equal(await readFile(join(directory, 'src', 'helper.js'), 'utf8'), helper);
    assert.equal(JSON.parse(await readFile(manifest, 'utf8')).version, '1.2.3');
});

test('refuses entries that differ only in case before writing', async (context) => {
    const directory = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'main.js': sources.js });
    const options = { manifest: join(directory, 'manifest.json'), outDir: join(directory, 'out') };
    await pack(options);
    const before = await readFile(join(options.outDir, 'main.js'));

    await writeFile(options.manifest, JSON.stringify({ version: '1.2.3', protocol_version: 1, extensions: [{ target: 'dashboard', entry: 'main.js' }, { target: 'orders.index', entry: 'Main.js' }] }));
    await assert.rejects(pack({ ...options, sources: { 'main.js': join(directory, 'main.js'), 'Main.js': join(directory, 'main.js') } }), /main\.js and Main\.js differ only in case/);
    assert.deepEqual(await readFile(join(options.outDir, 'main.js')), before);
});

test('replaces a symlinked output rather than writing through it', async (context) => {
    const directory = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'main.js': sources.js });
    const options = { manifest: join(directory, 'manifest.json'), outDir: join(directory, 'out') };
    const { sha256: digest } = await pack(options);

    // A worker destination that links to the existing archive must not destroy it.
    await rm(join(options.outDir, 'main.js'));
    await symlink('extension.zip', join(options.outDir, 'main.js'));
    await pack(options);

    assert.equal((await lstat(join(options.outDir, 'main.js'))).isSymbolicLink(), false);
    assert.match(await readFile(join(options.outDir, 'main.js'), 'utf8'), /Plain/);
    assert.equal(sha256(await readFile(join(options.outDir, 'extension.zip'))), digest);
    assert.deepEqual((await readdir(options.outDir)).sort(), ['extension.zip', 'main.js']);
});

// Windows file names cannot contain a colon.
test('lists inputs whose names contain a colon', { skip: process.platform === 'win32' }, async (context) => {
    const main = `import { Alert, definePartnerExtension } from '@prepbusiness/ui-extensions';
import { title } from './ui:helper.js';
definePartnerExtension(() => () => [Alert({ id: 'alert', title, description: 'Main', tone: 'info' })]);`;
    const directory = await fixture(context, [], { 'src/entry.js': main, 'src/ui:helper.js': `export const title = 'Helper';` });
    // Metafile inputs are relative to esbuild's working directory, so bundle from the source directory.
    const script = `import { bundleWorkerFiles } from ${JSON.stringify(pathToFileURL(resolve('dist/sdk/node/bundle.js')).href)};
const { inputs } = await bundleWorkerFiles('entry.js', { tsconfig: ${JSON.stringify(resolve('tsconfig.json'))} });
console.log(JSON.stringify(inputs));`;
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], { cwd: join(directory, 'src') });

    assert.ok(JSON.parse(stdout).includes(resolve(directory, 'src', 'ui:helper.js')));
});

test('packs in time zones west of UTC', async (context) => {
    const directory = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'src/main.js': sources.js });
    const out = join(directory, 'out');
    await run(process.execPath, [cli, 'pack', '--manifest', join(directory, 'manifest.json'), '--out', out, '--source', `main.js=${join(directory, 'src/main.js')}`], { env: { ...process.env, TZ: 'America/New_York' } });

    assert.deepEqual(Object.keys(unzipSync(await readFile(join(out, 'extension.zip')))).sort(), ['main.js', 'manifest.json']);
});

test('enforces entry and archive size limits', async (context) => {
    const directory = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'main.js': sources.js });
    const options = { manifest: join(directory, 'manifest.json'), outDir: join(directory, 'out') };

    const { files, bytes } = await pack(options);
    const entry = files.find(({ name }) => name === 'main.js').bytes;
    await assert.rejects(pack({ ...options, maxEntryBytes: entry - 1 }), /main\.js is \d+ bytes\. Entries must not exceed/);
    await assert.rejects(pack({ ...options, maxArchiveBytes: bytes - 1 }), /extension\.zip is \d+ bytes\. Archives must not exceed/);
    await pack({ ...options, maxEntryBytes: entry, maxTotalEntryBytes: entry, maxArchiveBytes: bytes });
    assert.deepEqual(limits, { manifestBytes: 16384, entryBytes: 1048576, totalEntryBytes: 3145728, archiveBytes: 1048576 });

    const two = await fixture(context, [{ target: 'dashboard', entry: 'a.js' }, { target: 'orders.index', entry: 'b.js' }], { 'a.js': sources.js, 'b.js': sources.js });
    const both = { manifest: join(two, 'manifest.json'), outDir: join(two, 'out') };
    await pack({ ...both, maxTotalEntryBytes: entry * 2 });
    await assert.rejects(pack({ ...both, maxTotalEntryBytes: entry * 2 - 1 }), /The entries total at least \d+ bytes\. Together they must not exceed/);
    await assert.rejects(run(process.execPath, [cli, 'pack', '--manifest', both.manifest, '--out', both.outDir, '--max-total-bytes', String(entry)]), /Together they must not exceed/);

    const large = await fixture(context, [{ target: 'dashboard', entry: 'main.js' }], { 'main.js': sources.js });
    const manifest = join(large, 'manifest.json');
    await writeFile(manifest, JSON.stringify({ version: '1.2.3', protocol_version: 1, extensions: [{ target: 'dashboard', entry: 'main.js' }] }).padEnd(16385, ' '));
    await assert.rejects(pack({ manifest, outDir: join(large, 'out') }), /manifest\.json is 16385 bytes\. The manifest must not exceed 16384 bytes/);

    await assert.rejects(run(process.execPath, [cli, 'pack', '--manifest', options.manifest, '--out', options.outDir, '--max-archive-bytes', String(bytes - 1)]), ({ code, stderr }) => {
        assert.equal(code, 1);
        assert.match(stderr, /^conveyr-ext: extension\.zip is/);

        return true;
    });
});

test('the CLI reports usage errors', async () => {
    const { stdout } = await run(process.execPath, [cli, '--help']);
    assert.match(stdout, /Usage: conveyr-ext pack/);

    for (const [args, message] of [
        [['publish'], /Unknown command publish/],
        [['pack', '--source', 'main.js'], /--source expects name=value/],
        [['pack', '--define', 'label=nope'], /--define label must be a JSON value/],
        [['pack', '--max-entry-bytes', '1kb'], /positive whole number/],
        [['pack', '--colour'], /Unknown option '--colour'/],
    ]) {
        await assert.rejects(run(process.execPath, [cli, ...args]), ({ code, stderr }) => code === 1 && message.test(stderr));
    }
});
