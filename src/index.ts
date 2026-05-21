import { loadConfig } from "./config.js";
import { TrelloClient } from "./trello.js";
import { runCard, type CardResult } from "./card-runner.js";

async function main() {
  const args = process.argv.slice(2);
  if (args[0] !== "run" || args.length < 2) {
    console.error("Usage: trello-agent run <cardUrl|id> [<card2> ...]");
    process.exit(2);
  }
  const cards = args.slice(1);
  const cfg = loadConfig();
  const trello = new TrelloClient(cfg.trelloKey, cfg.trelloToken);

  console.log(`Processing ${cards.length} card(s) in parallel...`);
  const results: CardResult[] = await Promise.all(cards.map((c) => runCard(cfg, trello, c)));

  console.log("\n=== Report ===");
  for (const r of results) {
    if (r.status === "success") {
      console.log(`✅ ${r.cardName} → ${r.branch} → ${r.prUrl}`);
    } else if (r.status === "no-changes") {
      console.log(`⚠️  ${r.cardName} → ${r.branch} → no changes (worktree: ${r.worktreePath})`);
    } else {
      console.log(`❌ ${r.cardName} → ${r.branch} → ERROR: ${r.error}`);
      if (r.worktreePath) console.log(`   worktree preserved: ${r.worktreePath}`);
    }
  }
  const failed = results.filter((r) => r.status === "error").length;
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal error:", err.message);
  process.exit(1);
});
