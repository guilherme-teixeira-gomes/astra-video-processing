// Grava a demonstração do ASTRA rodando (docker compose) e renderiza os slides.
// Pré-requisitos: `docker compose up -d --scale processor-service=3` na raiz e Google Chrome instalado.
//   npm install && node gravar-demo.js
// Saída: midia/demo.mp4, midia/marcas.json (início de cada cena) e midia/slides/*.png
const { chromium } = require("playwright-core");
const fs = require("fs"), path = require("path"), { execSync } = require("child_process");
const OUT = path.join(__dirname, "midia");
const SHOTS = path.join(OUT, "shots"), CLIPS = path.join(OUT, "videos-teste");
fs.rmSync(SHOTS, { recursive: true, force: true });
for (const d of [OUT, SHOTS, CLIPS, path.join(OUT, "slides")]) fs.mkdirSync(d, { recursive: true });
const W = 1280, H = 720;
const pause = (p, ms) => p.waitForTimeout(ms);
(async () => {
  const gen = (f, src) => fs.existsSync(path.join(CLIPS, f)) || execSync(`ffmpeg -loglevel error -y -f lavfi -i "${src}" -t 60 -pix_fmt yuv420p "${path.join(CLIPS, f)}"`);
  gen("palestra-fiap.mp4", "testsrc2=size=1280x720:rate=30");
  gen("aula-arquitetura.mp4", "mandelbrot=size=1280x720:rate=30");
  fs.writeFileSync(path.join(CLIPS, "video-corrompido.mp4"), "isto não é um vídeo\n");
  await fetch("http://localhost:8025/api/v1/messages", { method: "DELETE" }).catch(() => {}); // caixa do Mailpit limpa
  const b = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1.5,
    acceptDownloads: true });
  // Gravação via CDP screencast: cada frame com timestamp; a página ativa é a que está sendo gravada
    const frames = [];
  let active = null;
  async function record(page) {
    if (active) await active.send("Page.stopScreencast").catch(() => {});
    const cdp = await ctx.newCDPSession(page);
    cdp.on("Page.screencastFrame", async (f) => {
      const file = `${SHOTS}/${String(frames.length).padStart(6, "0")}.jpg`;
      frames.push({ file, t: f.metadata.timestamp });
      fs.writeFileSync(file, Buffer.from(f.data, "base64"));
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    active = cdp;
  }
  const p = await ctx.newPage();
  await record(p);
  const marks = {};
  const mark = (n) => { marks[n] = (Date.now() - t0) / 1000; console.log(`${n} @ ${marks[n].toFixed(1)}s`); };
  const t0 = Date.now();

  // 1) cadastro + login
  mark("cadastro");
  await p.goto("http://localhost:8080"); await pause(p, 2000);
  await p.click('text=Criar conta'); await pause(p, 1000);
  const inputs = p.locator("input");
  const n = await inputs.count();
  const email = `guilherme.demo${Date.now()%10000}@fiapx.com`;
  for (let i = 0; i < n; i++) {
    const t = await inputs.nth(i).getAttribute("type");
    const val = t === "password" ? "senha123" : t === "email" ? email : "Guilherme";
    await inputs.nth(i).pressSequentially(val, { delay: 60 }); await pause(p, 300);
  }
  await p.click('button:has-text("Criar conta")'); await pause(p, 2500);
  mark("login");
  if (await p.locator('input[type="password"]').count()) {
    const em = p.locator('input[type="email"]');
    if (!(await em.inputValue())) await em.pressSequentially(email, { delay: 50 });
    const pw = p.locator('input[type="password"]');
    if (!(await pw.inputValue())) await pw.pressSequentially("senha123", { delay: 60 });
    await pause(p, 600);
    await p.click('button:has-text("Entrar")');
  }
  await pause(p, 3000);

  // 2) upload múltiplo
  mark("upload");
  await p.setInputFiles('input[type="file"]', ["palestra-fiap.mp4", "aula-arquitetura.mp4", "video-corrompido.mp4"].map(f => path.join(CLIPS, f)));
  await pause(p, 2500);
  await p.click('button:has-text("Enviar")');
  mark("processando");
  // acompanha até concluir
  for (let i = 0; i < 90; i++) {
    await pause(p, 1000);
    const txt = await p.locator("body").innerText();
    if ((txt.match(/Concluído/g) || []).length >= 2 && !/Processando|Na fila/.test(txt)) break;
  }
  await pause(p, 3000);
  mark("concluido");

  // 3) download do zip + galeria dos frames
  const [dl] = await Promise.all([p.waitForEvent("download"), p.locator('button:has-text("Baixar .zip")').first().click()]);
  const zip = path.join(OUT, "frames.zip"); await dl.saveAs(zip);
  const FR = path.join(OUT, "frames"); fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR);
  execSync(`unzip -q "${zip}" -d "${FR}"`);
  const imgs = fs.readdirSync(FR).sort().slice(0, 24);
  fs.writeFileSync(path.join(FR, "index.html"), `<html><body style="margin:0;background:#111;font-family:Inter,sans-serif;color:#fff">
    <div style="padding:28px 40px;font-size:22px">frames.zip — ${fs.readdirSync(FR).filter(f=>f.endsWith(".png")).length} frames extraídos (1 por segundo)</div>
    <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:10px;padding:0 40px">
    ${imgs.map(f=>`<div><img src="${f}" style="width:100%;border-radius:6px"><div style="font-size:13px;opacity:.6;margin-top:4px">${f}</div></div>`).join("")}</div></body></html>`);
  await pause(p, 1500);
  mark("frames");
  const g = await ctx.newPage();
  await record(g);
  await g.goto("file://" + path.join(FR, "index.html")); await pause(g, 6000);

  // 4) Mailpit
  mark("mailpit");
  await g.goto("http://localhost:8025"); await pause(g, 2500);
  await g.locator("text=Falha no processamento").first().click(); await pause(g, 6000);

  // 5) RabbitMQ
  mark("rabbitmq");
  await g.goto("http://localhost:15682"); await pause(g, 1500);
  await g.fill('input[name="username"]', "guest"); await g.fill('input[name="password"]', "guest");
  await g.click('input[type="submit"]'); await pause(g, 2500);
  await g.goto("http://localhost:15682/#/queues"); await pause(g, 7000);

  // 6) Grafana
  mark("grafana");
  await g.goto("http://localhost:3001/d/astra-overview?orgId=1&refresh=5s&from=now-15m&to=now&kiosk"); await pause(g, 12000);
  mark("fim");
  await active.send("Page.stopScreencast").catch(() => {});
  // lista para o ffmpeg (concat com duração real de cada frame)
  const end = Date.now() / 1000;
  let list = "";
  frames.forEach((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].t : f.t + 1;
    list += `file '${f.file}'\nduration ${Math.max(0.001, next - f.t).toFixed(3)}\n`;
  });
  list += `file '${frames[frames.length - 1].file}'\n`;
  fs.writeFileSync(path.join(OUT, "list.txt"), list);
  fs.writeFileSync(path.join(OUT, "marcas.json"), JSON.stringify(marks, null, 2));
  console.log("frames:", frames.length);
  await ctx.close();

  // slides
  const s = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await s.goto("file://" + path.join(__dirname, "slides.html"));
  await s.waitForLoadState("networkidle"); await s.evaluate(() => document.fonts.ready);
  for (const el of await s.locator("section.slide").all())
    await el.screenshot({ path: path.join(OUT, "slides", (await el.getAttribute("id")) + ".png") });
  await b.close();

  execSync(`ffmpeg -loglevel error -y -f concat -safe 0 -i "${path.join(OUT, "list.txt")}" -vf "fps=30,scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p" -c:v libx264 -crf 20 "${path.join(OUT, "demo.mp4")}"`);
  console.log("ok:", path.join(OUT, "demo.mp4"));
})();
