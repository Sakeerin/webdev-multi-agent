import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { lintScripts } from './lint.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

describe('lintScripts', () => {
  const tempDirs = [];

  function makeTempRepo() {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lint-scripts-test-'));
    tempDirs.push(dir);
    writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n', 'utf8');
    mkdirSync(path.join(dir, 'scripts'), { recursive: true });
    return dir;
  }

  after(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes on all repository scripts under scripts/', () => {
    const result = lintScripts(REPO_ROOT);
    assert.equal(result.ok, true, `Unexpected syntax errors: ${JSON.stringify(result.errors)}`);
    assert.ok(result.checked.length >= 4);
    assert.deepEqual(result.errors, []);
  });

  it('recursively syntax-checks .mjs and .js files and reports syntax errors cleanly', () => {
    const dir = makeTempRepo();
    const nestedDir = path.join(dir, 'scripts', 'nested');
    mkdirSync(nestedDir, { recursive: true });
    writeFileSync(path.join(dir, 'scripts', 'good.mjs'), 'export const ok = true;\n', 'utf8');
    writeFileSync(path.join(nestedDir, 'bad.js'), 'export const broken = (\n', 'utf8');
    writeFileSync(path.join(nestedDir, 'ignore.txt'), 'not javascript (((\n', 'utf8');

    const result = lintScripts(dir);
    assert.equal(result.ok, false);
    assert.deepEqual(result.checked, ['scripts/good.mjs', 'scripts/nested/bad.js']);
    assert.equal(result.errors.length, 1);
    assert.equal(result.errors[0].file, 'scripts/nested/bad.js');
    assert.match(result.errors[0].message, /SyntaxError|Unexpected/i);
  });
});
