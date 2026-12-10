/**
 * Desktop → Railway /data/faces/<staffKey>.jpg (base64 chunk via SSH).
 */
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pairs = [
  ["C:\\Users\\E-MaxPCShop\\Desktop\\Даврбек.jpg", "6510829704"],
  ["C:\\Users\\E-MaxPCShop\\Desktop\\Асадбек.jpg", "2051507685"],
  ["C:\\Users\\E-MaxPCShop\\Desktop\\Шухрат.jpg", "2053863653"],
];

function runRailwaySsh(nodeCode, stdin = "") {
  return new Promise((resolve, reject) => {
    const child = spawn("railway", ["ssh", "--", "node", "-e", nodeCode], {
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
    if (stdin) child.stdin.write(stdin);
    child.stdin.end();
  });
}

for (const [local, key] of pairs) {
  if (!fs.existsSync(local)) {
    console.log(JSON.stringify({ key, ok: false, error: "local_missing", local }));
    continue;
  }
  const b64 = fs.readFileSync(local).toString("base64");
  const remote = `/data/faces/${key}.jpg`;
  const code = `
    const fs=require('fs');
    const chunks=[];
    process.stdin.on('data',d=>chunks.push(d));
    process.stdin.on('end',()=>{
      const b=Buffer.concat(chunks).toString().trim();
      fs.mkdirSync('/data/faces',{recursive:true});
      fs.writeFileSync(${JSON.stringify(remote)}, Buffer.from(b,'base64'));
      console.log(JSON.stringify({remote:${JSON.stringify(remote)}, bytes:fs.statSync(${JSON.stringify(remote)}).size}));
    });
  `;
  const r = await runRailwaySsh(code, b64);
  console.log(
    JSON.stringify({
      key,
      local,
      ok: r.code === 0,
      out: r.out.trim(),
      err: r.err.trim().slice(0, 200),
    })
  );
}