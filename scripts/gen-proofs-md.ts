// Writes docs/THEOREMS.md from packages/sdk/src/proofs.ts, the same table the /proofs page shows.
//   pnpm -C packages/sdk exec tsx ../../scripts/gen-proofs-md.ts
import { writeFileSync } from "node:fs";
import { THEOREMS, THEOREMS_PROVEN } from "../packages/sdk/src/proofs";

const groups: [string, string][] = [
  ["Sorryless/Handlers.lean", "Whole instructions, as compiled"],
  ["Sorryless/Verify.lean", "The 64-bit step functions the program runs"],
  ["Sorryless/Math.lean", "The curve, over unbounded numbers"],
];
let md = `# Theorems

Generated from \`packages/sdk/src/proofs.ts\` by \`scripts/gen-proofs-md.ts\`. The Lean sources are the
authority; each statement below is a paraphrase of the one in the file named. \`make axioms\` checks all
${THEOREMS_PROVEN} theorem declarations (some rows below group several) and fails on any \`sorry\` or
non-whitelisted axiom.
`;
for (const [file, title] of groups) {
  md += `\n## ${title} (\`${file}\`)\n\n| Theorem | Statement | In plain words |\n|---|---|---|\n`;
  for (const t of THEOREMS.filter((x) => x.file === file)) {
    const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
    md += `| \`${t.name}\` | \`${cell(t.statement)}\` | ${cell(t.plain)} |\n`;
  }
}
writeFileSync(new URL("../docs/THEOREMS.md", import.meta.url), md);
console.log(`docs/THEOREMS.md: ${THEOREMS.length} rows`);
