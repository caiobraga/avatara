import { seedDemoData } from "../src/lib/seed";

// Cria ou atualiza os influenciadores de demonstração. Idempotente: roda em todo build.
seedDemoData()
  .then(() => {
    console.log("Influenciadores de demonstração prontos.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Falha no seed:", err);
    process.exit(1);
  });
