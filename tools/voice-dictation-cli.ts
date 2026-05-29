#!/usr/bin/env bun
/**
 * sigmashake-voice-dictation — operator / agent CLI.
 *
 * A headless control surface over the SSG dictation API endpoints that the
 * voice-dictation plugin calls. Lets an AI agent run the deterministic matcher,
 * inspect templates, and save rule files without the browser UI.
 * Zero dependencies — argv, fetch, and process only.
 *
 * Config (env):
 *   SSG_BASE_URL      SSG daemon base URL (default http://127.0.0.1:7901)
 *   SSG_CSRF_TOKEN    CSRF token — required for match and save commands
 *
 * Usage:
 *   voice-dictation-cli templates
 *   voice-dictation-cli match --text "<input>" [--template <id>] [--slots <json>]
 *   voice-dictation-cli save --name <rule-name> --preview "<rules-content>"
 *   voice-dictation-cli --help
 *
 * Exit codes: 0 ok, 1 runtime/HTTP error, 2 usage error.
 */

const BASE_URL = (process.env.SSG_BASE_URL ?? "http://127.0.0.1:7901").replace(/\/+$/, "");

const CSRF_TOKEN = process.env.SSG_CSRF_TOKEN ?? "";

interface Flags {
  _: string[];
  [key: string]: string | boolean | string[];
}

function parseArgs(argv: string[]): Flags {
  const flags: Flags = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      flags._.push(arg);
    }
  }
  return flags;
}

function out(data: unknown): void {
  console.log(JSON.stringify(data, null, 2));
}

function fail(message: string, code = 1): never {
  console.error(`error: ${message}`);
  process.exit(code);
}

function csrfHeaders(): Record<string, string> {
  if (!CSRF_TOKEN) fail("SSG_CSRF_TOKEN is not set — required for mutating commands", 2);
  return { "content-type": "application/json", "x-sigmashake-token": CSRF_TOKEN };
}

const HELP = `voice-dictation-cli — sigmashake-voice-dictation agent CLI

Usage:
  voice-dictation-cli templates
      List available rule templates (GET /api/rules/dictate/templates).

  voice-dictation-cli match --text "<plain-english description>"
                            [--template <template-id>]
                            [--slots '{"slot":"value"}']
      Run the deterministic matcher (POST /api/rules/dictate).

  voice-dictation-cli save --name <rule-name> --preview "<rules-content>"
      Save the matched rule to disk (POST /api/rules/dictate/save).

  voice-dictation-cli --help
      This usage text.

Env:
  SSG_BASE_URL      SSG daemon URL (default http://127.0.0.1:7901)
  SSG_CSRF_TOKEN    CSRF token, required for match and save`;

async function cmdTemplates(): Promise<void> {
  const res = await fetch(`${BASE_URL}/api/rules/dictate/templates`);
  if (!res.ok) fail(`GET /api/rules/dictate/templates returned ${res.status}: ${await res.text()}`);
  out({ command: "templates", ...(await res.json()) });
}

async function cmdMatch(flags: Flags): Promise<void> {
  const text = flags.text;
  if (typeof text !== "string" || !text.trim()) {
    fail('`match` requires --text "<description>"', 2);
  }

  const payload: Record<string, unknown> = { text };
  if (typeof flags.template === "string") payload.template_id = flags.template;
  if (typeof flags.slots === "string") {
    try {
      payload.slots = JSON.parse(flags.slots);
    } catch {
      fail('--slots must be valid JSON (e.g. \'{"slot":"value"}\')', 2);
    }
  }

  const res = await fetch(`${BASE_URL}/api/rules/dictate`, {
    method: "POST",
    headers: csrfHeaders(),
    body: JSON.stringify(payload),
  });
  if (!res.ok) fail(`POST /api/rules/dictate returned ${res.status}: ${await res.text()}`);
  out({ command: "match", ...(await res.json()) });
}

async function cmdSave(flags: Flags): Promise<void> {
  const name = flags.name;
  if (typeof name !== "string" || !name.trim()) {
    fail("`save` requires --name <rule-name>", 2);
  }
  const preview = flags.preview;
  if (typeof preview !== "string" || !preview.trim()) {
    fail('`save` requires --preview "<rules-content>"', 2);
  }

  const res = await fetch(`${BASE_URL}/api/rules/dictate/save`, {
    method: "POST",
    headers: csrfHeaders(),
    body: JSON.stringify({ name, preview }),
  });
  if (!res.ok) fail(`POST /api/rules/dictate/save returned ${res.status}: ${await res.text()}`);
  out({ command: "save", ...(await res.json()) });
}

async function main(): Promise<void> {
  const flags = parseArgs(process.argv.slice(2));
  const cmd = flags._[0];

  if (flags.help || cmd === "help") {
    console.log(HELP);
    process.exit(0);
  }
  if (!cmd) {
    console.error(HELP);
    process.exit(2);
  }

  switch (cmd) {
    case "templates":
      await cmdTemplates();
      break;
    case "match":
      await cmdMatch(flags);
      break;
    case "save":
      await cmdSave(flags);
      break;
    default:
      fail(`unknown command: ${cmd}`, 2);
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
