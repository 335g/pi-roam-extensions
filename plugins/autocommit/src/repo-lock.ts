// Repository-wide coordination between sessions' workers (separate processes, possibly on the session's machine): a
// lock every autocommit git mutation holds, a short push lease that pauses other sessions' checkpoints while a push
// runs, and per-session leases so an automatic history rewrite only happens while no other session is active.
//
// Everything lives inside the git directory (never in the working tree):
//   pi-autocommit.lock/       the lock directory (atomic mkdir; stale after LOCK_TTL_MS)
//   pi-autocommit.push        the push lease (written before a push is allowed, removed after it, stale after TTL)
//   pi-autocommit.sessions/   one lease file per session, touched when that session does autocommit work

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

/** The lock directory's name in the git directory. */
export const LOCK_DIR_NAME = "pi-autocommit.lock";
/** The push lease file's name in the git directory. */
export const PUSH_LEASE_NAME = "pi-autocommit.push";
/** The directory of the sessions' lease files in the git directory. */
export const SESSIONS_DIR_NAME = "pi-autocommit.sessions";

/** A lock older than this without being released is taken over (a crashed worker never releases its own). */
export const LOCK_TTL_MS = 10 * 60 * 1000;
/** How long one call waits for the repository lock before giving up (the next boundary retries). */
const LOCK_WAIT_MS = 30 * 1000;
const LOCK_RETRY_MIN_MS = 150;
const LOCK_RETRY_MAX_MS = 1000;
/** A push lease older than this is stale (the push's afterTool hook clears it; a crash leaves it). */
export const PUSH_LEASE_TTL_MS = 2 * 60 * 1000;
/** How long a session waits for another session's push to finish. */
const PUSH_WAIT_MS = 60 * 1000;
/** Another session counts as active when its lease was touched within this window. */
export const SESSION_LEASE_TTL_MS = 10 * 60 * 1000;

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pathIn(env: ExecutionEnv, gitDir: string, name: string, context: Context): Promise<string | undefined> {
	const joined = await env.joinPath([gitDir, name], context);
	return joined.ok ? joined.value : undefined;
}

/** Held repository lock; release it when the work under it ends (idempotent). */
export interface RepoLock {
	release(): Promise<void>;
}

/**
 * Acquires the repository lock under `gitDir`, waiting up to LOCK_WAIT_MS. Returns `undefined` when it could not be
 * acquired (another session kept it, or a filesystem error): the caller skips its git work and the next boundary
 * retries. A lock directory older than LOCK_TTL_MS is taken over.
 */
export async function acquireRepoLock(
	env: ExecutionEnv,
	gitDir: string,
	sessionId: string,
	context: Context,
): Promise<RepoLock | undefined> {
	const lockPath = await pathIn(env, gitDir, LOCK_DIR_NAME, context);
	if (lockPath === undefined) return undefined;
	const ownerPath = await pathIn(env, lockPath, "owner", context);
	const started = Date.now();
	let wait = LOCK_RETRY_MIN_MS;

	for (;;) {
		const made = await env.createDir(lockPath, undefined, context);
		if (made.ok) {
			if (ownerPath !== undefined) {
				await env.writeFile(ownerPath, `${sessionId}\n${new Date().toISOString()}\n`, context);
			}
			let released = false;
			return {
				release: async () => {
					if (released) return;
					released = true;
					await env.remove(lockPath, { recursive: true, force: true }, context);
				},
			};
		}

		// Already held: take over when it is older than the TTL, else wait a little.
		const info = await env.fileInfo(lockPath, context);
		if (info.ok && Date.now() - info.value.mtimeMs > LOCK_TTL_MS) {
			await env.remove(lockPath, { recursive: true, force: true }, context);
			continue;
		}
		if (Date.now() - started >= LOCK_WAIT_MS) return undefined;
		await sleep(wait);
		wait = Math.min(LOCK_RETRY_MAX_MS, Math.round(wait * 1.5));
	}
}

/** Touches this session's lease: it is active in this repository now. Best-effort. */
export async function touchSessionLease(
	env: ExecutionEnv,
	gitDir: string,
	sessionId: string,
	context: Context,
): Promise<void> {
	const dir = await pathIn(env, gitDir, SESSIONS_DIR_NAME, context);
	if (dir === undefined) return;
	const made = await env.createDir(dir, { recursive: true }, context);
	if (!made.ok) {
		// The directory may exist; a real failure makes the file write below fail too (best-effort).
	}
	const file = await pathIn(env, dir, sessionId, context);
	if (file === undefined) return;
	await env.writeFile(file, `${new Date().toISOString()}\n`, context);
}

/** The other sessions whose lease was touched within SESSION_LEASE_TTL_MS. */
export async function otherActiveSessions(
	env: ExecutionEnv,
	gitDir: string,
	ownSessionId: string,
	context: Context,
): Promise<string[]> {
	const dir = await pathIn(env, gitDir, SESSIONS_DIR_NAME, context);
	if (dir === undefined) return [];
	const listed = await env.listDir(dir, context);
	if (!listed.ok) return [];
	const now = Date.now();
	const active: string[] = [];
	for (const entry of listed.value) {
		if (entry.name === ownSessionId || entry.kind !== "file") continue;
		if (now - entry.mtimeMs <= SESSION_LEASE_TTL_MS) active.push(entry.name);
	}
	return active;
}

/** Whether the push lease path is present now (for `clearPushLease` to remove). */
export async function clearPushLease(env: ExecutionEnv, gitDir: string, context: Context): Promise<void> {
	const file = await pathIn(env, gitDir, PUSH_LEASE_NAME, context);
	if (file === undefined) return;
	await env.remove(file, { force: true }, context);
}

/** Writes the push lease: other sessions pause their checkpoints until it is cleared (or turns stale). */
export async function setPushLease(
	env: ExecutionEnv,
	gitDir: string,
	sessionId: string,
	context: Context,
): Promise<void> {
	const file = await pathIn(env, gitDir, PUSH_LEASE_NAME, context);
	if (file === undefined) return;
	await env.writeFile(file, `${sessionId}\n${new Date().toISOString()}\n`, context);
}

/**
 * Waits until no push lease is in effect (the push's afterTool hook clears it; a stale lease is removed).
 * Returns `false` when another session's push kept the lease past PUSH_WAIT_MS.
 */
export async function waitForPushLease(env: ExecutionEnv, gitDir: string, context: Context): Promise<boolean> {
	const file = await pathIn(env, gitDir, PUSH_LEASE_NAME, context);
	if (file === undefined) return true;
	const started = Date.now();
	for (;;) {
		const info = await env.fileInfo(file, context);
		if (!info.ok) return true;
		if (Date.now() - info.value.mtimeMs > PUSH_LEASE_TTL_MS) {
			await env.remove(file, { force: true }, context);
			return true;
		}
		if (Date.now() - started >= PUSH_WAIT_MS) return false;
		await sleep(250);
	}
}
