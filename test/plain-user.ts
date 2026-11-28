/** A fenced user message (lib/fence.ts) back in the plain layout the prompt
 * tests compare against: no id line, no tags, no supporting-material heading. */
export function plainUser(user: string): string {
  return user
    .replace(/^FENCE ID: [0-9a-f]+\n\n/, "")
    .replace(/<quoted-[0-9a-f]+>\n/g, "")
    .replace(/\n<\/quoted-[0-9a-f]+>/g, "")
    .replace("SUPPORTING MATERIAL (evidence and fact-check):\n\n", "");
}
