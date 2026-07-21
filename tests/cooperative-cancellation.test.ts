import { describe, expect, test } from "bun:test";
import { createFsFromVolume, Volume } from "memfs";
import { createShellSession } from "../src/shell-session.ts";
import { createVirtualFS } from "../src/fs/memfs-adapter.ts";
import { builtinCommands } from "../src/commands/index.ts";

function createSession() {
  return createShellSession({ fs: createVirtualFS(createFsFromVolume(new Volume())), cwd: "/", env: {}, commands: builtinCommands });
}

describe("cooperative loop cancellation", () => {
  test("AbortController cancels an infinite while loop with bounded latency", async () => {
    const session = createSession();
    const controller = new AbortController();
    const execution = session.run("while true; do :; done", { signal: controller.signal });
    const started = performance.now();
    setTimeout(() => controller.abort(), 10);
    expect((await execution.exit).exitCode).toBe(130);
    expect(performance.now() - started).toBeLessThan(500);
    await session.dispose();
  });

  test("kill cancels nested until and for control flow", async () => {
    const session = createSession();
    const execution = session.run("until false; do for item in a b c; do :; done; done");
    const started = performance.now();
    setTimeout(() => execution.kill(), 10);
    expect((await execution.exit).exitCode).toBe(130);
    expect(performance.now() - started).toBeLessThan(500);
    await session.dispose();
  });

  test("cancels loops in substitutions and sourced scripts", async () => {
    const session = createSession();
    await session.run("printf 'while true; do :; done' > /loop.sh").exit;
    for (const command of ["echo $(while true; do :; done)", "source /loop.sh"]) {
      const controller = new AbortController();
      const execution = session.run(command, { signal: controller.signal });
      setTimeout(() => controller.abort(), 10);
      expect((await execution.exit).exitCode).toBe(130);
    }
    await session.dispose();
  });

  test("keeps large finite-loop checkpoint overhead bounded", async () => {
    const session = createSession();
    const items = Array.from({ length: 10_000 }, (_, index) => String(index)).join(" ");
    const started = performance.now();
    const result = await session.run(`for i in ${items}; do :; done`).exit;
    expect(result.exitCode).toBe(0);
    expect(performance.now() - started).toBeLessThan(2_000);
    await session.dispose();
  });
});
