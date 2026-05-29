import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
if (existsSync(dist)) {
  rmSync(dist, { recursive: true, force: true });
  console.log(`removed ${dist}`);
} else {
  console.log("nothing to clean");
}
