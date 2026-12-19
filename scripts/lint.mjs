import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function collectScriptFilesRecursive(baseDir, currentDir = baseDir, results = []) {
  if (lstatSync(currentDir, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Refusing to traverse symbolic link directory: ${currentDir}`);
  }
  if (!existsSync(currentDir)) {
    return results;
  }

  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing to lint symbolic link: ${fullPath}`);
    }
    if (entry.isDirectory()) {
      collectScriptFilesRecursive(baseDir, fullPath, results);
    } else if (entry.isFile() && (entry.name.endsWith('.mjs') || entry.name.endsWith('.js'))) {
      results.push(fullPath);
    }
  }
  return results;
}

export function lintScripts(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const scriptsDir = path.join(resolvedRoot, 'scripts');
  const files = collectScriptFilesRecursive(scriptsDir);
  const checked = [];
  const errors = [];

  for (const filePath of files) {
    const relPath = path.relative(resolvedRoot, filePath).replaceAll('\\', '/');
    checked.push(relPath);
    const result = spawnSync(process.execPath, ['--check', filePath], { encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      const detail = result.error
        ? result.error.message
        : (result.stderr || result.stdout || `node --check exited with status ${result.status}`).trim();
      errors.push({ file: relPath, message: detail });
    }
  }

  return {
    ok: errors.length === 0,
    checked,
    errors,
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  try {
    const rootDir = path.resolve(__dirname, '..');
    const result = lintScripts(rootDir);

    if (!result.ok) {
      console.error(`Root scripts lint failed (${result.errors.length} error(s)):`);
      for (const err of result.errors) {
        console.error(`  - ${err.file}: ${err.message}`);
      }
      process.exit(1);
    }

    console.log(`Root scripts lint passed: ${result.checked.length} file(s) checked.`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
