import { buildBlob } from "./script/compiler";
import { PROFILE_LIMIT, readProfile } from "./profiles";

export const REPO = "https://github.com/levifrsn63/win68he-re";
const API = "https://api.github.com/repos/levifrsn63/win68he-re/issues";
export const POST_TITLE = { profile: "[Mirage preset]", scripts: "[Mirage scripts]" };
export type ShareKind = keyof typeof POST_TITLE;

export function shareFile(text: string) {
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value)) return { kind: "profile" as const, text: JSON.stringify(readProfile(text)) };
  if (!value.length || value.length > 16 || value.some(s => !s || typeof s.name !== "string" || typeof s.src !== "string"))
    throw new Error("Choose a Mirage settings profile or a Scripts export.");
  const scripts = value.map(({name, src}) => ({name, src}));
  buildBlob(scripts, { travelMm: 3.5 });
  return { kind: "scripts" as const, text: JSON.stringify(scripts) };
}

export async function encodeShare(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return btoa(Array.from(bytes, x => String.fromCharCode(x)).join(""));
}

export async function decodeShare(encoded: string) {
  if (encoded.length > PROFILE_LIMIT) throw new Error("Attachment is too large.");
  const bytes = Uint8Array.from(atob(encoded), x => x.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      total += value.length;
      if (total > PROFILE_LIMIT) throw new Error("Attachment expands beyond 64 KB.");
      chunks.push(new Uint8Array(value));
    }
  } finally { await reader.cancel(); }
  return shareFile(await new Blob(chunks).text());
}

interface Issue {
  number: number;
  title: string;
  body: string | null;
  pull_request?: unknown;
  user: { login: string } | null;
  comments: number;
}

export async function listShares(signal: AbortSignal) {
  const response = await fetch(API + "?per_page=100&state=open&sort=created", { signal });
  if (!response.ok) throw new Error("GitHub could not load community posts.");
  const issues: Issue[] = await response.json();
  return issues.flatMap(issue => {
    if (issue.pull_request) return [];
    const kind = (Object.keys(POST_TITLE) as ShareKind[]).find(key => issue.title.startsWith(POST_TITLE[key]));
    const attachment = issue.body?.match(/^mirage68:([A-Za-z0-9+/=]+)\s*$/m);
    if (!kind || !attachment) return [];
    return [{ number: issue.number, title: issue.title.slice(POST_TITLE[kind].length).trim(),
      author: issue.user?.login ?? "Unknown", comments: issue.comments, kind, encoded: attachment[1],
      url: REPO + "/issues/" + issue.number }];
  });
}
