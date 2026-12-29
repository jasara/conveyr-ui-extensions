import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

const run = promisify(execFile);
const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const normalise = path => path.replace(/^\.\//, '');

// Scripts are skipped because prepack runs this suite.
async function packedFiles() {
    // Windows installs npm as a .cmd shim, which only runs through a shell.
    const { stdout } = await run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { shell: process.platform === 'win32' });
    const [{ files }] = JSON.parse(stdout);
    return new Map(files.map(file => [file.path, file.mode]));
}

// Reads one file from the packed tarball, which holds 512-byte tar headers followed by padded contents.
async function packedFile(context, name) {
    const destination = await mkdtemp(join(tmpdir(), 'ui-ext-pack-'));
    context.after(() => rm(destination, { recursive: true, force: true }));
    const { stdout } = await run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', destination], { shell: process.platform === 'win32' });
    const [{ filename }] = JSON.parse(stdout);
    const tarball = gunzipSync(await readFile(join(destination, filename)));

    for (let offset = 0; offset + 512 <= tarball.length;) {
        const path = tarball.toString('utf8', offset, offset + 100).replace(/\0.*$/s, '');
        const size = parseInt(tarball.toString('utf8', offset + 124, offset + 136), 8) || 0;
        if (path === `package/${name}`) return tarball.toString('utf8', offset + 512, offset + 512 + size);
        offset += 512 + Math.ceil(size / 512) * 512;
    }

    assert.fail(`${name} is missing from the tarball`);
}

test('the package is configured for public publishing', () => {
    assert.equal(manifest.private, undefined);
    assert.deepEqual(manifest.publishConfig, { access: 'public' });
    assert.equal(manifest.license, 'MIT');
    assert.equal(manifest.repository.url, 'git+https://github.com/jasara/conveyr-ui-extensions.git');
    assert.equal(manifest.scripts.prepack, 'npm test');
});

test('the tarball ships only the built SDK and package metadata', async () => {
    const files = await packedFiles();
    for (const path of files.keys()) {
        assert.match(path, /^(dist\/sdk\/.+|package\.json|README\.md|LICENSE)$/, path);
    }

    const targets = Object.values(manifest.exports).flatMap(Object.values);
    for (const target of [...targets, manifest.bin['ui-ext'], 'LICENSE']) {
        assert.ok(files.has(normalise(target)), `${target} is missing from the tarball`);
    }
});

test('the ui-ext bin is an executable node script', async () => {
    const bin = normalise(manifest.bin['ui-ext']);
    const files = await packedFiles();

    assert.equal(files.get(bin) & 0o111, 0o111);
    assert.match(await readFile(bin, 'utf8'), /^#!\/usr\/bin\/env node\n/);
});

// npm publish rewrites a bin path it would clean, such as one with a ./ prefix, and warns that it was invalid.
test('the packed package.json keeps the ui-ext bin as npm would normalise it', async (context) => {
    const packed = JSON.parse(await packedFile(context, 'package.json'));

    assert.deepEqual(packed.bin, { 'ui-ext': 'dist/sdk/node/cli.js' });
    assert.deepEqual(packed.bin, manifest.bin);
});

test('the release publishes only when the tag matches the package version', { skip: process.platform === 'win32' && 'the check runs in a POSIX shell' }, async () => {
    const workflow = await readFile('.github/workflows/release.yml', 'utf8');
    const check = workflow.match(/name: Match the tag to the package version\n\s+run: (.+)\n/)[1];
    const passes = tag => {
        try {
            execFileSync('sh', ['-c', check], { env: { ...process.env, GITHUB_REF_NAME: tag }, stdio: 'ignore' });
            return true;
        } catch {
            return false;
        }
    };

    assert.ok(workflow.indexOf(check) < workflow.indexOf('npm publish'));
    assert.equal(passes(`v${manifest.version}`), true);
    assert.equal(passes(`v${manifest.version}.1`), false);
    assert.equal(passes('v0.0.0-mismatch'), false);
    assert.equal(passes(manifest.version), false);
});
