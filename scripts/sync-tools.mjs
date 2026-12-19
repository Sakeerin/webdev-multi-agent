import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parseFrontmatter } from './validate-agents.mjs';

export const SUPPORTED_TARGETS = Object.freeze(['claude', 'cursor', 'gemini', 'codex']);

const CLAUDE_TOOL_MAP = Object.freeze({
  read_file: Object.freeze(['Read', 'Glob', 'Grep']),
  write_file: Object.freeze(['Write']),
  edit_file: Object.freeze(['Edit']),
  run_command: Object.freeze(['Bash']),
  search_web: Object.freeze(['WebSearch']),
});

export function mapClaudeTools(tools = []) {
  const mapped = [];
  const seen = new Set();
  for (const tool of tools) {
    const claudeTools = CLAUDE_TOOL_MAP[tool];
    if (!claudeTools) {
      continue;
    }
    for (const claudeTool of claudeTools) {
      if (!seen.has(claudeTool)) {
        seen.add(claudeTool);
        mapped.push(claudeTool);
      }
    }
  }
  return mapped;
}

function escapeTomlBasicString(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function escapeTomlMultilineString(value) {
  return String(value)
    .replace(/\r\n/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/"""/g, '\\"\\"\\"');
}

export function renderCodexToml({ name, description, skills = [], body = '' }) {
  const skillsArray = skills.map((s) => `"${escapeTomlBasicString(s)}"`).join(', ');
  const rewrittenBody = String(body)
    .replaceAll('](../skills/', '](../../.agents/skills/')
    .replaceAll('<../skills/', '<../../.agents/skills/');
  const normalizedBody = escapeTomlMultilineString(rewrittenBody.trimEnd());

  return [
    `# Generated from .agents/agents/${name}.md by scripts/sync-tools.mjs`,
    `name = "${escapeTomlBasicString(name)}"`,
    `description = "${escapeTomlBasicString(description)}"`,
    `skills = [${skillsArray}]`,
    `instructions = """`,
    normalizedBody,
    '"""\n',
  ].join('\n');
}

function renderClaudeAgentMarkdown({ stem, data, body }) {
  const mappedTools = mapClaudeTools(Array.isArray(data.tools) ? data.tools : []);
  const skills = Array.isArray(data.skills) ? data.skills : [];
  const skillsLines = skills.map((skill) => `  - ${JSON.stringify(skill)}`).join('\n');

  return [
    '---',
    `name: ${JSON.stringify(data.name ?? stem)}`,
    `description: ${JSON.stringify(data.description ?? '')}`,
    `tools: ${mappedTools.join(', ')}`,
    'skills:',
    skillsLines,
    '---',
    `<!-- Generated from .agents/agents/${stem}.md by scripts/sync-tools.mjs -->`,
    '',
    body.replace(/^\r?\n/, ''),
  ].join('\n');
}

function renderCursorOrchestratorRule() {
  return [
    '---',
    'description: "Deterministic 6-step multi-agent orchestrator workflow (Plan -> Design -> Build -> Verify -> Secure -> Ship)"',
    'globs:',
    'alwaysApply: true',
    '---',
    '<!-- Generated from AGENTS.md by scripts/sync-tools.mjs -->',
    '',
    '# Multi-Agent Orchestrator Rule',
    '',
    'Follow the deterministic 6-step pipeline (`Plan -> Design -> Build -> Verify -> Secure -> Ship`), proof-driven handoffs, and 2-strike circuit breaker defined in [AGENTS.md](../../AGENTS.md).',
    '',
    '- Delegate specialized stages to the sub-agents in `.cursor/agents/` and skills in `.cursor/skills/`.',
    '- Maintain task scope, acceptance criteria, and strike counters in `PLAN.md` before building.',
    '- Never skip `Step 5 (Secure)` or `Step 6 (Ship)`, and run `git status --porcelain` immediately after read-only security audits.',
    '',
  ].join('\n');
}

function renderMirroredMarkdown({ stem, raw }) {
  const normalized = raw.replace(/\r\n/g, '\n');
  const marker = `<!-- Generated from .agents/agents/${stem}.md by scripts/sync-tools.mjs -->`;
  const closeIdx = normalized.indexOf('\n---', 3);
  if (closeIdx === -1) {
    return `${marker}\n\n${normalized}`;
  }
  const splitPoint = closeIdx + 4;
  const frontmatterBlock = normalized.slice(0, splitPoint);
  const restBody = normalized.slice(splitPoint).replace(/^\n*/, '');
  return `${frontmatterBlock}\n${marker}\n\n${restBody}`;
}

function assertInsideDir(baseDir, candidatePath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedBase, resolvedCandidate);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing path operation outside managed directory: ${candidatePath}`);
  }
  return resolvedCandidate;
}

function assertNotSymlinkDir(dirPath) {
  if (lstatSync(dirPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Refusing to operate on symbolic link directory: ${dirPath}`);
  }
}

function assertNotSymlinkFile(filePath) {
  if (lstatSync(filePath, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Refusing to operate on symbolic link file: ${filePath}`);
  }
}

function assertNoSymlinkAncestors(resolvedRoot, targetDir) {
  const resolvedTarget = assertInsideDir(resolvedRoot, targetDir);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  const segments = rel.split(path.sep).filter(Boolean);
  let current = resolvedRoot;
  for (const segment of segments) {
    current = path.join(current, segment);
    assertNotSymlinkDir(current);
  }
}

function resolveExistingTargets(resolvedRoot) {
  const existing = [];
  for (const candidate of SUPPORTED_TARGETS) {
    const toolDir = path.join(resolvedRoot, `.${candidate}`);
    assertNotSymlinkDir(toolDir);
    if (existsSync(toolDir)) {
      existing.push(candidate);
    }
  }
  return existing;
}

function assertManagedDirsSafe(resolvedRoot, targets) {
  assertNotSymlinkDir(path.join(resolvedRoot, '.agents'));
  assertNotSymlinkDir(path.join(resolvedRoot, '.agents', 'agents'));
  assertNotSymlinkDir(path.join(resolvedRoot, '.agents', 'skills'));

  for (const currentTarget of targets) {
    if (currentTarget === 'codex') {
      assertNotSymlinkDir(path.join(resolvedRoot, '.codex'));
      assertNotSymlinkDir(path.join(resolvedRoot, '.codex', 'agents'));
      continue;
    }

    const toolDir = path.join(resolvedRoot, `.${currentTarget}`);
    assertNotSymlinkDir(toolDir);
    assertNotSymlinkDir(path.join(toolDir, 'agents'));
    assertNotSymlinkDir(path.join(toolDir, 'skills'));
    if (currentTarget === 'cursor') {
      assertNotSymlinkDir(path.join(toolDir, 'rules'));
    }
  }
}

function collectFilesRecursive(baseDir, currentDir = baseDir, results = []) {
  assertNotSymlinkDir(currentDir);
  if (!existsSync(currentDir)) {
    return results;
  }
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing to traverse symbolic link inside managed directory: ${fullPath}`);
    }
    if (entry.isDirectory()) {
      collectFilesRecursive(baseDir, fullPath, results);
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).replaceAll('\\', '/');
      results.push({ fullPath, relPath });
    }
  }
  return results;
}

function collectExistingManagedFiles(resolvedRoot, targets) {
  const managedFiles = [];

  for (const currentTarget of targets) {
    if (currentTarget === 'codex') {
      const codexAgentsDir = path.join(resolvedRoot, '.codex', 'agents');
      if (existsSync(codexAgentsDir)) {
        const entries = readdirSync(codexAgentsDir, { withFileTypes: true }).sort((a, b) =>
          a.name.localeCompare(b.name)
        );
        for (const entry of entries) {
          const entryPath = path.join(codexAgentsDir, entry.name);
          if (entry.isSymbolicLink()) {
            throw new Error(`Refusing to operate on symbolic link file: ${entryPath}`);
          }
          if (entry.isFile() && entry.name.endsWith('.toml')) {
            const absPath = assertInsideDir(codexAgentsDir, entryPath);
            managedFiles.push({ posixRel: `.codex/agents/${entry.name}`, absPath });
          }
        }
      }
      continue;
    }

    const toolDir = `.${currentTarget}`;
    const agentsManagedDir = path.join(resolvedRoot, toolDir, 'agents');
    if (existsSync(agentsManagedDir)) {
      const entries = readdirSync(agentsManagedDir, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      for (const entry of entries) {
        const entryPath = path.join(agentsManagedDir, entry.name);
        if (entry.isSymbolicLink()) {
          throw new Error(`Refusing to operate on symbolic link file: ${entryPath}`);
        }
        if (entry.isFile() && entry.name.endsWith('.md')) {
          const absPath = assertInsideDir(agentsManagedDir, entryPath);
          managedFiles.push({ posixRel: `${toolDir}/agents/${entry.name}`, absPath });
        }
      }
    }

    const skillsManagedDir = path.join(resolvedRoot, toolDir, 'skills');
    if (existsSync(skillsManagedDir)) {
      for (const item of collectFilesRecursive(skillsManagedDir)) {
        const absPath = assertInsideDir(skillsManagedDir, item.fullPath);
        managedFiles.push({ posixRel: `${toolDir}/skills/${item.relPath}`, absPath });
      }
    }

    if (currentTarget === 'cursor') {
      const cursorRulesDir = path.join(resolvedRoot, '.cursor', 'rules');
      const orchestratorMdcPath = assertInsideDir(
        cursorRulesDir,
        path.join(cursorRulesDir, 'orchestrator.mdc')
      );
      assertNotSymlinkFile(orchestratorMdcPath);
      if (existsSync(orchestratorMdcPath)) {
        managedFiles.push({
          posixRel: '.cursor/rules/orchestrator.mdc',
          absPath: orchestratorMdcPath,
        });
      }
    }
  }

  return managedFiles;
}

function pruneEmptyDirsRecursive(skillsRootDir, currentDir = skillsRootDir) {
  assertNotSymlinkDir(currentDir);
  if (!existsSync(currentDir)) {
    return;
  }
  const entries = readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const childPath = path.join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing to operate on symbolic link inside managed directory: ${childPath}`);
    }
    if (entry.isDirectory()) {
      const childDir = assertInsideDir(skillsRootDir, childPath);
      pruneEmptyDirsRecursive(skillsRootDir, childDir);
    }
  }
  if (currentDir !== skillsRootDir && readdirSync(currentDir).length === 0) {
    assertInsideDir(skillsRootDir, currentDir);
    rmdirSync(currentDir);
  }
}

export function syncTools(
  rootDir,
  { target = 'all', dryRun = false, clean = false, check = false } = {}
) {
  if (target !== 'all' && target !== 'existing' && !SUPPORTED_TARGETS.includes(target)) {
    throw new Error(
      `Unsupported target "${target}". Supported targets: all, existing, ${SUPPORTED_TARGETS.join(', ')}.`
    );
  }

  const resolvedRoot = path.resolve(rootDir);
  const targets =
    target === 'all'
      ? [...SUPPORTED_TARGETS]
      : target === 'existing'
        ? resolveExistingTargets(resolvedRoot)
        : [target];
  assertManagedDirsSafe(resolvedRoot, targets);

  const agentsDir = path.join(resolvedRoot, '.agents', 'agents');
  const skillsDir = path.join(resolvedRoot, '.agents', 'skills');

  if (!existsSync(agentsDir)) {
    throw new Error(`Missing source sub-agents directory: ${agentsDir}`);
  }
  if (!existsSync(skillsDir)) {
    throw new Error(`Missing source skills directory: ${skillsDir}`);
  }

  const agentFiles = readdirSync(agentsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .sort((a, b) => a.name.localeCompare(b.name));

  const parsedAgents = agentFiles.map((entry) => {
    const stem = entry.name.replace(/\.md$/, '');
    const raw = readFileSync(path.join(agentsDir, entry.name), 'utf8');
    const parsed = parseFrontmatter(raw);
    if (!parsed.ok) {
      throw new Error(`Cannot parse .agents/agents/${entry.name}: ${parsed.error}`);
    }
    return { stem, raw, data: parsed.data, body: parsed.body };
  });

  const skillFiles = collectFilesRecursive(skillsDir).map((entry) => ({
    relPath: entry.relPath,
    content: readFileSync(entry.fullPath),
  }));

  const plannedEntries = [];
  const addPlannedFile = (relPath, contentBufferOrString) => {
    const posixRel = relPath.replaceAll('\\', '/');
    const absPath = assertInsideDir(resolvedRoot, path.join(resolvedRoot, relPath));
    const buffer = Buffer.isBuffer(contentBufferOrString)
      ? contentBufferOrString
      : Buffer.from(contentBufferOrString, 'utf8');
    plannedEntries.push({ posixRel, absPath, buffer });
  };

  for (const currentTarget of targets) {
    if (currentTarget === 'codex') {
      for (const agent of parsedAgents) {
        const tomlContent = renderCodexToml({
          name: agent.data.name ?? agent.stem,
          description: agent.data.description ?? '',
          skills: Array.isArray(agent.data.skills) ? agent.data.skills : [],
          body: agent.body,
        });
        addPlannedFile(`.codex/agents/${agent.stem}.toml`, tomlContent);
      }
      continue;
    }

    const toolDir = `.${currentTarget}`;

    for (const agent of parsedAgents) {
      const renderedAgent =
        currentTarget === 'claude'
          ? renderClaudeAgentMarkdown(agent)
          : renderMirroredMarkdown(agent);
      addPlannedFile(`${toolDir}/agents/${agent.stem}.md`, renderedAgent);
    }

    for (const skillFile of skillFiles) {
      addPlannedFile(`${toolDir}/skills/${skillFile.relPath}`, skillFile.content);
    }

    if (currentTarget === 'cursor') {
      addPlannedFile('.cursor/rules/orchestrator.mdc', renderCursorOrchestratorRule());
    }
  }

  const files = plannedEntries.map((entry) => entry.posixRel);
  const plannedSet = new Set(files);
  const existingManaged =
    clean || check ? collectExistingManagedFiles(resolvedRoot, targets) : [];
  const staleItems = existingManaged.filter((item) => !plannedSet.has(item.posixRel));
  const stale = staleItems.map((item) => item.posixRel);
  const removed = clean ? [...stale] : [];

  if (check) {
    const drifted = [];
    for (const entry of plannedEntries) {
      assertNoSymlinkAncestors(resolvedRoot, path.dirname(entry.absPath));
      assertNotSymlinkFile(entry.absPath);
      if (!existsSync(entry.absPath) || !readFileSync(entry.absPath).equals(entry.buffer)) {
        drifted.push(entry.posixRel);
      }
    }
    return {
      targets,
      dryRun,
      check: true,
      inSync: drifted.length === 0 && stale.length === 0,
      files,
      removed,
      drifted,
      stale,
    };
  }

  if (!dryRun) {
    for (const entry of plannedEntries) {
      const parentDir = path.dirname(entry.absPath);
      assertNoSymlinkAncestors(resolvedRoot, parentDir);
      assertNotSymlinkFile(entry.absPath);
      mkdirSync(parentDir, { recursive: true });
      writeFileSync(entry.absPath, entry.buffer);
    }

    if (clean) {
      for (const item of staleItems) {
        assertNotSymlinkFile(item.absPath);
        unlinkSync(item.absPath);
      }
      for (const currentTarget of targets) {
        if (currentTarget !== 'codex') {
          pruneEmptyDirsRecursive(path.join(resolvedRoot, `.${currentTarget}`, 'skills'));
        }
      }
    }
  }

  return { targets, dryRun, check: false, files, removed };
}

function parseCliArgs(argv) {
  let target = 'all';
  let dryRun = false;
  let clean = false;
  let check = false;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--clean') {
      clean = true;
    } else if (arg === '--check') {
      check = true;
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    } else if (arg === '--help' || arg === '-h') {
      return { help: true, target, dryRun, clean, check };
    } else {
      throw new Error(`Unknown argument: "${arg}".`);
    }
  }

  return { help: false, target, dryRun, clean, check };
}

const USAGE_TEXT = `Usage: node scripts/sync-tools.mjs [--target=all|existing|${SUPPORTED_TARGETS.join('|')}] [--dry-run] [--clean] [--check]`;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      console.log(USAGE_TEXT);
      process.exit(0);
    }

    const rootDir = path.resolve(__dirname, '..');
    const result = syncTools(rootDir, {
      target: args.target,
      dryRun: args.dryRun,
      clean: args.clean,
      check: args.check,
    });

    if (args.check) {
      if (result.inSync) {
        if (result.targets.length === 0) {
          console.log('Sync check passed: no mirrored tool directories found (0 targets checked).');
        } else {
          console.log(
            `Sync check passed: ${result.files.length} file(s) in sync across target(s) [${result.targets.join(', ')}].`
          );
        }
        process.exit(0);
      }
      console.error(
        `Sync check failed across target(s) [${result.targets.join(', ')}] (${result.drifted.length} drifted, ${result.stale.length} stale):`
      );
      for (const file of result.drifted) {
        console.error(`  - [drifted] ${file}`);
      }
      for (const file of result.stale) {
        console.error(`  - [stale] ${file}`);
      }
      process.exit(1);
    }

    if (result.targets.length === 0) {
      console.log('No mirrored tool directories found; nothing to sync.');
    } else {
      const modeLabel = result.dryRun ? 'Dry-run complete' : 'Synced';
      const cleanSuffix = args.clean
        ? ` (${result.removed.length} stale file(s) ${result.dryRun ? 'would be removed' : 'removed'})`
        : '';
      console.log(
        `${modeLabel}: ${result.files.length} file(s) across target(s) [${result.targets.join(', ')}]${cleanSuffix}.`
      );
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error(USAGE_TEXT);
    process.exit(1);
  }
}
