#!/usr/bin/env node
/* ============================================================
   build.mjs — encrypts the site in src/ into the published pages.

   Every .html page in src/ gets its local CSS and JS inlined, is
   encrypted with AES-256-GCM (key from PBKDF2-SHA256, 1 000 000
   iterations) and written to the same path at the repo root as a
   small password page. Nothing readable is published: src/ is
   git-ignored, so the plaintext never leaves this machine.

   Usage:  SITE_PASS='your password' node tools/build.mjs
   ============================================================ */
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src");
const ITERATIONS = 1000000;   // each password guess costs an attacker this many hashes

const pass = process.env.SITE_PASS;
if(!pass){ console.error("Set SITE_PASS, e.g. SITE_PASS='…' node tools/build.mjs"); process.exit(1); }

const b64 = buf => Buffer.from(buf).toString("base64");
const { subtle } = globalThis.crypto;

async function walk(dir){
  const out = [];
  for(const e of await readdir(dir, { withFileTypes: true })){
    const p = join(dir, e.name);
    if(e.isDirectory()) out.push(...await walk(p));
    else if(e.name.endsWith(".html")) out.push(p);
  }
  return out;
}

const isLocal = href => !/^(https?:)?\/\//.test(href) && !href.startsWith("data:");

async function inline(file){
  const dir = dirname(file);
  let html = await readFile(file, "utf8");
  // The gate page's policy applies after decryption; drop the inner one.
  html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, "");
  for(const m of [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)]){
    if(!isLocal(m[1])) continue;
    const css = await readFile(join(dir, m[1]), "utf8");
    html = html.replace(m[0], () => `<style>\n${css}\n</style>`);
  }
  for(const m of [...html.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)]){
    if(!isLocal(m[1])) continue;
    const js = await readFile(join(dir, m[1]), "utf8");
    if(/<\/script/i.test(js)) throw new Error(`${m[1]} contains </script>`);
    html = html.replace(m[0], () => `<script type="module">\n${js}\n</script>`);
  }
  return html;
}

const salt = crypto.getRandomValues(new Uint8Array(16));
const material = await subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
const key = await subtle.deriveKey(
  { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
  material, { name: "AES-GCM", length: 256 }, false, ["encrypt"]
);

function gatePage(payload, up){
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#160C28">
<title>Albin Ekström</title>
<link rel="stylesheet" href="${up}gate.css">
</head>
<body>
<main class="gate">
  <form id="gate" hidden>
    <label for="pass">Password</label>
    <div class="row">
      <input type="password" id="pass" autocomplete="current-password" autocapitalize="none" spellcheck="false">
      <button type="submit" aria-label="Unlock">→</button>
    </div>
    <label class="rem"><input type="checkbox" id="remember" checked><span>Remember on this device</span></label>
    <p id="msg" role="status" aria-live="polite"></p>
  </form>
  <noscript><p>This page needs JavaScript.</p></noscript>
</main>
<script id="payload" type="application/json">${JSON.stringify(payload)}</script>
<script src="${up}gate.js"></script>
</body>
</html>
`;
}

const pages = await walk(SRC);
for(const file of pages){
  const rel = relative(SRC, file);
  const depth = rel.split(sep).length - 1;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(await inline(file));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  const payload = { v: 1, iter: ITERATIONS, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  const out = join(ROOT, rel);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, gatePage(payload, "../".repeat(depth)));
  console.log("sealed", rel);
}
