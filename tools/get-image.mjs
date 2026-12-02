// npm run get-image: the disk image of the live site -> out/cc.erofs, so a fresh clone can build and test
// without building the image itself (that needs WSL; see README). The file's name is a hash of its bytes: checked.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SITE = "https://cc.colombus.fun/";
const get = async (path) => {
  const r = await fetch(SITE + path);
  if (!r.ok) throw new Error(`${SITE + path}: the server answered ${r.status}`);
  return r;
};
const { image, bytes } = await (await get("version.json")).json();
console.log(`downloading ${image} (${(bytes / 1048576).toFixed(0)} MiB)…`);
const data = Buffer.from(await (await get(image)).arrayBuffer());
const hash = createHash("sha256").update(data).digest("hex").slice(0, 12);
if (image !== `img/cc-${hash}.bin`) throw new Error(`the download is damaged: ${image} has the hash ${hash}. Try again`);
const out = fileURLToPath(new URL("../out/", import.meta.url));
mkdirSync(out, { recursive: true });
writeFileSync(out + "cc.erofs", data);
console.log("out/cc.erofs is ready");
