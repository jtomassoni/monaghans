import { clearFacebookHistoryOlderThan } from '../lib/facebook-history';

async function main() {
  const result = await clearFacebookHistoryOlderThan(undefined, { vacuum: true });
  console.log(
    `Cleared Facebook history before ${result.cutoff}: ${result.polls} checks, ${result.imports} imports, ${result.posts} posts.`
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
