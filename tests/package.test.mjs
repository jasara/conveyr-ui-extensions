import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { promisify } from 'node:util';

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

test('the package is configured for public publishing', () => {
    assert.equal(manifest.private, undefined);
    assert.deepEqual(manifest.publishConfig, { access: 'public' });
    assert.equal(manifest.repository.url, 'git+https://github.com/jasara/conveyr-ui-extensions.git');
    assert.equal(manifest.scripts.prepack, 'npm test');
});

test('the tarball ships only the built SDK and package metadata', async () => {
    const files = await packedFiles();
    for (const path of files.keys()) {
        assert.match(path, /^(dist\/sdk\/.+|package\.json|README\.md|LICENSE)$/, path);
    }

    const targets = Object.values(manifest.exports).flatMap(Object.values);
    for (const target of [...targets, manifest.bin['ui-ext']]) {
        assert.ok(files.has(normalise(target)), `${target} is missing from the tarball`);
    }
});

test('the ui-ext bin is an executable node script', async () => {
    const bin = normalise(manifest.bin['ui-ext']);
    const files = await packedFiles();

    assert.equal(files.get(bin) & 0o111, 0o111);
    assert.match(await readFile(bin, 'utf8'), /^#!\/usr\/bin\/env node\n/);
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
