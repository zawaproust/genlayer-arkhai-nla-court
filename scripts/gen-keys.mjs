// scripts/gen-keys.mjs — generate the three throwaway Base Sepolia wallets
// (buyer / relayer / seller) into ./keys/*.key (0600). Testnet only, no value.
// Fund each with Base Sepolia ETH from the public faucet, then mint tGEN to
// the buyer (see README). Never commit keys/ — it is gitignored.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { writeFileSync, mkdirSync } from "fs";

const dir = new URL("../keys/", import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
for (const role of ["buyer", "relayer", "seller"]) {
  const pk = generatePrivateKey();
  writeFileSync(`${dir}${role}.key`, pk + "\n", { mode: 0o600 });
  console.log(`${role.padEnd(8)} ${privateKeyToAccount(pk).address}`);
}
console.log("\nKeys written to ./keys/ (0600). Fund them from the Base Sepolia faucet,");
console.log("then mint tGEN to the buyer: see README 'Setup'.");
