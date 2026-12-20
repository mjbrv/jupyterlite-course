/**
 * Starts Course Lab for the browser tests on a throwaway folder, with its own
 * settings and workspaces, so a run never touches your lessons or preferences.
 * Set COURSE_LAB_PYTHON to pick the Python that has Course Lab installed.
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PORT, TOKEN } from './settings.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = dirname(here);
const temp = join(here, '.tmp');
const work = join(temp, 'work');

rmSync(temp, { recursive: true, force: true });
mkdirSync(join(work, '.git'), { recursive: true });
writeFileSync(join(work, '.env'), 'EXAMPLE=1\n');
cpSync(join(here, 'notebooks'), work, { recursive: true });
cpSync(join(repo, 'content', 'audio'), join(work, 'audio'), { recursive: true });
const lesson = 'lesson-01-html-and-css.ipynb';
cpSync(join(repo, 'content', lesson), join(work, lesson));

const server = spawn(
  process.env.COURSE_LAB_PYTHON ?? 'python',
  [
    '-m',
    'course_lab',
    work,
    '--no-browser',
    '--ip=localhost',
    `--port=${PORT}`,
    '--ServerApp.port_retries=0',
    `--IdentityProvider.token=${TOKEN}`
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      JUPYTER_CONFIG_DIR: join(temp, 'config'),
      JUPYTER_RUNTIME_DIR: join(temp, 'runtime'),
      JUPYTERLAB_SETTINGS_DIR: join(temp, 'settings'),
      JUPYTERLAB_WORKSPACES_DIR: join(temp, 'workspaces')
    }
  }
);
server.on('error', err => {
  console.error(`Could not start Course Lab: ${err.message}`);
  process.exit(1);
});
server.on('exit', code => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal));
}
