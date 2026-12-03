// npm run get-image: the disk images of the live site -> out/cc.erofs and out/cpp.erofs, so a fresh clone can build and test
// without building them itself (that needs WSL; see README). A file's name is a hash of its bytes: checked.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SITE = "https://cc.colombus.fun/";
const get = async (path) => {
  const r = await fetch(SITE + path);
  if (!r.ok) throw new Error(`${SITE + path}: the server answered ${r.status}`);
  return r;
};
const version = await (await get("version.json")).json();
const out = fileURLToPath(new URL("../out/", import.meta.url));
mkdirSync(out, { recursive: true });
for (const [name, { image, bytes }] of [["cc", version], ["cpp", version.cpp]]) {
  console.log(`downloading ${image} (${(bytes / 1048576).toFixed(0)} MiB)…`);
  const data = Buffer.from(await (await get(image)).arrayBuffer());
  const hash = createHash("sha256").update(data).digest("hex").slice(0, 12);
  if (image !== `img/${name}-${hash}.bin`) throw new Error(`the download is damaged: ${image} has the hash ${hash}. Try again`);
  writeFileSync(`${out}${name}.erofs`, data);
  console.log(`out/${name}.erofs is ready`);
}
