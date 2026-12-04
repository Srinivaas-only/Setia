/**
 * lib/db/source-tag.ts — event source tagging (TECH §11.6, B36).
 * `source` is set by server code, NEVER from request input:
 *   seed          — demo workspaces touched by seed scripts
 *   judge_sandbox — sandbox routes
 *   team_test     — acting user (or linked Telegram user) has memberships.is_team
 *   real_revoiced — owner marked the inbound note as re-voiced
 *   real_user     — otherwise
 *
 * Money rule reminder: no money handled here.
 */

export type EventSource = 'real_user' | 'real_revoiced' | 'team_test' | 'judge_sandbox' | 'seed';

/** Derive the event source for a run (TECH §11.6 rules). */
export function eventSource(input: {
  isSandbox: boolean;
  isDemoWorkspace: boolean;
  actorIsTeam: boolean; // memberships.is_team of the acting user
  revoiced: boolean; // owner marked the note as re-voiced (/ulang, console checkbox)
}): EventSource {
  if (input.isSandbox) return 'judge_sandbox';
  if (input.isDemoWorkspace) return 'seed';
  if (input.revoiced) return 'real_revoiced';
  if (input.actorIsTeam) return 'team_test';
  return 'real_user';
}
