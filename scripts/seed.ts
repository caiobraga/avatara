import { isEmpty, resetData, seedDemoCreators } from "../src/lib/seed";

// pnpm db:seed          -> cria os criadores de demonstração se o banco estiver vazio
// pnpm db:seed --reset  -> apaga tudo e cria de novo
async function main() {
  if (process.argv.includes("--reset")) await resetData();
  if (!(await isEmpty())) {
    console.log("O banco já tem dados. Use --reset para recomeçar.");
    return;
  }
  const withHeyGen = await seedDemoCreators();
  console.log(`Criadores de demonstração criados (${withHeyGen} com avatar da HeyGen).`);
}

main().then(() => process.exit(0));
