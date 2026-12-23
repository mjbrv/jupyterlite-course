/**
 * Starts koolGee for the browser tests on a throwaway folder, with its own
 * settings and workspaces, so a run never touches your lessons or preferences.
 * Set KOOLGEE_PYTHON to pick the Python that has koolGee installed.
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
writeFileSync(join(work, 'narration.wav'), silentWav(60));
// Short enough that a test can wait for it to end and the next step to start.
writeFileSync(join(work, 'short.wav'), silentWav(3));
cpSync(join(repo, 'content', 'audio'), join(work, 'audio'), { recursive: true });
const lesson = 'lesson-01-html-and-css.ipynb';
cpSync(join(repo, 'content', lesson), join(work, lesson));

/** A silent recording long enough that it is still playing when a test stops it. */
function silentWav(seconds) {
  const rate = 8000;
  const samples = Buffer.alloc(rate * seconds, 128); // 8-bit mono; 128 is silence
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // one channel
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28); // bytes per second
  header.writeUInt16LE(1, 32); // bytes per sample
  header.writeUInt16LE(8, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

const server = spawn(
  process.env.KOOLGEE_PYTHON ?? 'python',
  [
    '-m',
    'koolgee',
    work,
    '--no-browser',
    '--ip=localhost',
    `--port=${PORT}`,
    '--ServerApp.port_retries=0',
    // The tests reach the app as `window.jupyterapp`.
    '--LabApp.expose_app_in_browser=True',
    `--IdentityProvider.token=${TOKEN}`
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      JUPYTER_CONFIG_DIR: join(temp, 'config'),
      JUPYTER_RUNTIME_DIR: join(temp, 'runtime'),
      JUPYTERLAB_SETTINGS_DIR: join(temp, 'settings'),
      // No "newer koolGee" notice: the tests must not depend on PyPI.
      KOOLGEE_NO_UPDATE_CHECK: '1',
      JUPYTERLAB_WORKSPACES_DIR: join(temp, 'workspaces')
    }
  }
);
server.on('error', err => {
  console.error(`Could not start koolGee: ${err.message}`);
  process.exit(1);
});
server.on('exit', code => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal));
}
