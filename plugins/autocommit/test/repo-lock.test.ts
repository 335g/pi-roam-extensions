import assert from "node:assert";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
	acquireRepoLock,
	clearPushLease,
	LOCK_DIR_NAME,
	LOCK_TTL_MS,
	otherActiveSessions,
	PUSH_LEASE_NAME,
	PUSH_LEASE_TTL_MS,
	setPushLease,
	touchSessionLease,
	waitForPushLease,
} from "../src/repo-lock.ts";

const context = {} as never;

async function withGitDir(run: (gitDir: string) => Promise<void>): Promise<void> {
	const dir = await mkdtemp(join(tmpdir(), "autocommit-lock-"));
	const gitDir = join(dir, ".git");
	await mkdir(gitDir);
	try {
		await run(gitDir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

void describe("repository lock", () => {
	void it("is exclusive until released, then can be taken again", async () => {
		await withGitDir(async (gitDir) => {
			const env = new NodeExecutionEnv({ cwd: gitDir });
			const first = await acquireRepoLock(env, gitDir, "session-a", context);
			assert.notStrictEqual(first, undefined);
			// Held: a second acquisition gives up quickly only if stale; here we just release and re-take.
			await first?.release();
			const second = await acquireRepoLock(env, gitDir, "session-b", context);
			assert.notStrictEqual(second, undefined);
			await second?.release();
			// Release is idempotent.
			await second?.release();
		});
	});

	void it("takes over a lock left older than its TTL", async () => {
		await withGitDir(async (gitDir) => {
			const env = new NodeExecutionEnv({ cwd: gitDir });
			const lockPath = join(gitDir, LOCK_DIR_NAME);
			await mkdir(lockPath);
			await writeFile(join(lockPath, "owner"), "dead-session\n", "utf8");
			const old = new Date(Date.now() - LOCK_TTL_MS - 60_000);
			await utimes(lockPath, old, old);
			const lock = await acquireRepoLock(env, gitDir, "session-a", context);
			assert.notStrictEqual(lock, undefined);
			await lock?.release();
		});
	});
});

void describe("push lease", () => {
	void it("waits until cleared, and clears a stale lease itself", async () => {
		await withGitDir(async (gitDir) => {
			const env = new NodeExecutionEnv({ cwd: gitDir });
			await setPushLease(env, gitDir, "session-a", context);
			setTimeout(() => void clearPushLease(env, gitDir, context), 100);
			assert.strictEqual(await waitForPushLease(env, gitDir, context), true);

			// A lease older than its TTL is stale: removed and not waited on.
			await setPushLease(env, gitDir, "session-b", context);
			const file = join(gitDir, PUSH_LEASE_NAME);
			const old = new Date(Date.now() - PUSH_LEASE_TTL_MS - 60_000);
			await utimes(file, old, old);
			assert.strictEqual(await waitForPushLease(env, gitDir, context), true);
		});
	});
});

void describe("session leases", () => {
	void it("lists other sessions touched recently, never itself", async () => {
		await withGitDir(async (gitDir) => {
			const env = new NodeExecutionEnv({ cwd: gitDir });
			await touchSessionLease(env, gitDir, "session-a", context);
			await touchSessionLease(env, gitDir, "session-b", context);
			assert.deepStrictEqual(await otherActiveSessions(env, gitDir, "session-a", context), ["session-b"]);
			assert.deepStrictEqual(await otherActiveSessions(env, gitDir, "session-c", context), [
				"session-a",
				"session-b",
			]);
			// An old lease no longer counts as active.
			const lease = join(gitDir, "pi-autocommit.sessions", "session-b");
			const old = new Date(Date.now() - 60 * 60 * 1000);
			await utimes(lease, old, old);
			assert.deepStrictEqual(await otherActiveSessions(env, gitDir, "session-a", context), []);
		});
	});
});
