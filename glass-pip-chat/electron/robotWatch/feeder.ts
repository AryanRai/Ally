import { spawn, type ChildProcess } from 'node:child_process';

const RESTART_MS = 30_000;

/**
 * Runs the program that fills the recordings folder with live runs, e.g. one that copies them from a bucket.
 * The command comes only from the user's own settings file. It lives as long as Ally: it is told to stop by its input closing.
 */
export function startFeeder(command: string[], onIssue: (issue: string) => void): () => void {
  let child: ChildProcess | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const run = () => {
    let rest = '';
    child = spawn(command[0], command.slice(1), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    child.stdin?.on('error', () => {});
    child.stdout?.setEncoding('utf8').on('data', (text: string) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop()!.slice(-2000);
      for (const line of lines) try { onIssue(String(JSON.parse(line).issue ?? '').slice(0, 200)); } catch { /* not for us */ }
    });
    let over = false;
    const ended = (why: string) => {
      if (over || stopped) return;
      over = true;
      onIssue(why);
      timer = setTimeout(run, RESTART_MS);
    };
    child.on('error', error => ended(`Live runs could not start: ${error.message}`));
    child.on('exit', code => ended(`Live runs stopped (code ${code}). Trying again.`));
  };
  run();
  return () => { stopped = true; clearTimeout(timer); child?.stdin?.end(); child?.kill(); };
}
