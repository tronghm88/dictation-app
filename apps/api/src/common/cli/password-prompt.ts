/** Password input for the setup commands (seed:user, seed:admin). Never echoes or logs it. */

/** Reads one line from a TTY without echoing it. */
function promptHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  return new Promise((resolve, reject) => {
    process.stdout.write(question);
    let value = '';
    const finish = (err?: Error) => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') return finish();
        if (ch === '\u0003') return finish(new Error('Cancelled'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    stdin.on('data', onData);
  });
}

/** Non-interactive use (piped stdin): first line = password, second line = confirmation. */
async function readPipedLines(): Promise<string[]> {
  let data = '';
  for await (const chunk of process.stdin) data += String(chunk);
  return data.split(/\r?\n/);
}

/**
 * Asks for a password twice: a hidden prompt on a TTY, or the first two lines of piped stdin.
 * Throws when the two values differ.
 */
export async function readPasswordTwice(): Promise<string> {
  let password: string;
  let confirm: string;
  if (process.stdin.isTTY) {
    password = await promptHidden('Password: ');
    confirm = await promptHidden('Repeat password: ');
  } else {
    const lines = await readPipedLines();
    password = lines[0] ?? '';
    confirm = lines[1] ?? '';
  }
  if (password !== confirm) throw new Error('Passwords do not match');
  return password;
}
