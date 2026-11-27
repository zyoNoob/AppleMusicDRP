// Runs child processes with an argument array (never a shell string), so paths
// with spaces or quotes reach the program intact. In dry-run mode it only
// records what it would have run.

import { spawn } from "node:child_process";

export const EXIT = { OK: 0, ERROR: 1, USAGE: 2, CLIENT_RUNNING: 3, REFUSED: 4 };

const show = arg => (/[\s"']/.test(arg) ? JSON.stringify(arg) : arg);

export function createRunner({ dryRun, log }) {
    const steps = [];

    async function run(cmd, args = [], opts = {}) {
        const line = [cmd, ...args].map(show).join(" ");
        steps.push(line);
        if (dryRun) {
            log(`[dry-run] ${line}`);
            return { code: 0, stdout: "", stderr: "" };
        }
        log(`$ ${line}`);
        return new Promise((resolve, reject) => {
            const child = spawn(cmd, args, {
                cwd: opts.cwd,
                env: { ...process.env, ...opts.env },
                stdio: ["ignore", "pipe", "pipe"],
                windowsHide: true
            });
            let stdout = "";
            let stderr = "";
            child.stdout.on("data", chunk => { stdout += chunk; });
            child.stderr.on("data", chunk => { stderr += chunk; });
            child.on("error", reject);
            child.on("close", code => resolve({ code: code ?? 1, stdout, stderr }));
        });
    }

    return { run, steps };
}
