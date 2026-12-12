import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Runner } from "./types.ts";

const execFileP = promisify(execFile);

/**
 * A `Runner` for use OUTSIDE Pi (the standalone daemon), backed by
 * child_process.execFile. Mirrors `pi.exec` semantics: on timeout the child is
 * killed and any partial stdout is returned (which is how `macmon pipe` /
 * `nvidia-smi` sampling works).
 */
export const localRunner: Runner = async (cmd, args, opts) => {
  try {
    const { stdout } = await execFileP(cmd, args, {
      timeout: opts?.timeout ?? 5000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { stdout, code: 0 };
  } catch (e) {
    const err = e as { stdout?: string; code?: number };
    return { stdout: err?.stdout ?? "", code: err?.code ?? 1 };
  }
};
