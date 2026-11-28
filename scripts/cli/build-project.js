#!/usr/bin/env node
'use strict';
/**
 * Headless RetroStudio build.
 *
 *   node scripts/cli/build-project.js <projectDir> [--out <dir>] [--keep-build] [--verbose]
 *
 * <projectDir> is a RetroStudio project folder (its name is the project name)
 * containing Sources/ in the IDE layout. Writes <out>/<Project>.rwp and
 * <out>/runtime/<Project>.rwa (default <out>: <projectDir>/dist) using the
 * studio's own BuildSystem/RwaService/RwpService. See headless-studio.js.
 */

const path = require('node:path');
const { buildProject } = require('./headless-studio');

const USAGE = 'Usage: node build-project.js <projectDir> [--out <dir>] [--keep-build] [--verbose]';

function parseArgs(argv) {
  const opts = { projectDir: null, outDir: null, keepBuild: false, verbose: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out') {
      if (!argv[i + 1]) throw new Error('--out requires a directory');
      opts.outDir = argv[++i];
    } else if (arg === '--keep-build') {
      opts.keepBuild = true;
    } else if (arg === '--verbose') {
      opts.verbose = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!opts.projectDir) {
      opts.projectDir = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (!opts.projectDir) {
    console.error(USAGE);
    return 2;
  }

  const result = await buildProject(opts.projectDir, opts);
  const files = result.summary?.outputFiles?.length ?? 0;
  console.log(`[RetroStudio CLI] Built ${result.projectName}: ${files} build output(s), ${result.summary?.outputSize ?? '?'}`);
  console.log(`[RetroStudio CLI] ${path.relative(process.cwd(), result.rwaPath) || result.rwaPath} (${result.rwaBytes.length} bytes)`);
  console.log(`[RetroStudio CLI] ${path.relative(process.cwd(), result.rwpPath) || result.rwpPath} (${result.rwpBytes.length} bytes)`);
  return 0;
}

main().then((code) => {
  process.exitCode = code;
}, (error) => {
  console.error(`[RetroStudio CLI] ${error && error.stack ? error.stack : error}`);
  process.exitCode = 1;
});
