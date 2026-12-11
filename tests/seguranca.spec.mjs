// Testes de segurança com dados fictícios. Nenhum dado real é usado aqui.
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.route("https://accounts.google.com/**", r => r.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
});

const ym = () => new Date().toISOString().slice(0, 7);
function backupAdulterado() {
  return {
    app: "bolso",
    config: {
      invV1: true, grpV1: true, budgets: {}, invoicePaid: {},
      accounts: [{ id: "a1", name: "Conta Teste", kind: "dia", initial: 0, icon: "<b id=a>x</b>" }],
      cards: [{ id: "k1", name: "Cartão Teste", limit: 100, closeDay: '1"><b id=d>x</b>', dueDay: 10, accountId: "a1" }],
      categories: [{ id: "c1", kind: "exp", name: "Teste", icon: '<a id="pwn" href="https://example.com">Sessão expirada</a>' }],
    },
    months: { [ym()]: [{ id: 'x" data-tab="more', type: "exp", amount: 10, date: ym() + "-01", catId: "c1", accountId: "a1", paid: true, desc: "Compra teste" }] },
  };
}

test("backup adulterado não injeta HTML na tela", async ({ page }) => {
  await page.goto("./?demo");
  await page.click("nav [data-tab=more]");
  await page.click('[data-act="import"]');
  await page.fill("#imp", JSON.stringify(backupAdulterado()));
  await page.click("#doImp");
  await page.click('[data-cb="0"]');
  for (const tab of ["home", "tx", "rep", "lim", "cards"]) {
    await page.click(`nav [data-tab=${tab}]`);
    await expect(page.locator("#pwn, #a, #d")).toHaveCount(0);
  }
  await page.click("nav [data-tab=tx]");
  await expect(page.locator("#view")).toContainText("Compra teste");
  const id = await page.locator('#view [data-act="edit"]').first().getAttribute("data-id");
  expect(id).toMatch(/^[\w.:-]+$/);
  // o id consertado continua abrindo o lançamento
  await page.locator('#view [data-act="edit"]').first().click();
  await expect(page.locator("#txf [name=desc]")).toHaveValue("Compra teste");
});

test("dados válidos passam pela conferência sem mudar", async ({ page }) => {
  await page.goto("./?demo");
  await expect(page.locator(".hero .lbl")).toHaveText("Disponível nas contas");
  const same = await page.evaluate(() => { const a = JSON.stringify(snapshot()); const d = JSON.parse(a); return validBackup(d) && JSON.stringify(d.config) === JSON.stringify(S.cfg) && JSON.stringify(d.months) === JSON.stringify(S.months); });
  expect(same).toBe(true);
});

test("CSV não deixa descrição virar fórmula", async ({ page }) => {
  await page.goto("./?demo");
  await page.evaluate(() => { putItem({ id: "f1", type: "exp", amount: 5, desc: "=1+1", date: todayStr(), accountId: S.cfg.accounts[0].id, catId: S.cfg.categories[0].id, paid: true }); });
  await page.click("nav [data-tab=more]");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-act="export"][data-fmt="csv"]')]);
  const txt = await (await dl.createReadStream()).toArray().then(b => Buffer.concat(b).toString("utf8"));
  expect(txt).toContain(`"'=1+1"`);
  expect(txt).toMatch(/;"-5";/); // valor negativo continua número
});

test("não abre dentro de iframe de outro site", async ({ page }) => {
  // duas origens de mentira: o app em bolso.test (servido a partir do servidor local) e o "site estranho" em fora.test
  await page.route("http://bolso.test/**", async r => r.fulfill({ response: await r.fetch({ url: r.request().url().replace("http://bolso.test", "http://localhost:4173") }) }));
  await page.route("http://fora.test/", r => r.fulfill({ contentType: "text/html", body: `<iframe src="http://bolso.test/?demo" width="400" height="400"></iframe>` }));
  await page.goto("http://fora.test/");
  const f = page.frames()[1]; await f.waitForLoadState();
  await expect(f.locator("body")).toContainText("só abre no próprio endereço");
});

async function comDigital(page, prf) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: prf, automaticPresenceSimulation: true } });
}
async function ativarBloqueio(page, pin) {
  await page.goto("./");
  await page.click('[data-act="startEmpty"]');
  await page.evaluate(() => { putItem({ id: "s1", type: "exp", amount: 77.7, desc: "Segredo de teste", date: todayStr(), accountId: S.cfg.accounts[0].id, catId: S.cfg.categories[0].id, paid: true }); markChanged(); });
  await page.click("nav [data-tab=more]");
  await page.click('[data-act="lockOn"]');
  await page.fill("#pinf [name=p1]", pin); await page.fill("#pinf [name=p2]", pin);
  await page.click("#pinf button[type=submit]");
  await expect(page.locator("#toast")).toContainText("Bloqueio ativado");
}
const rawData = page => page.evaluate(async () => JSON.stringify(await kvGet("data")));

test("bloqueio com digital e PIN: dados criptografados, abre com qualquer um", async ({ page }) => {
  await comDigital(page, true);
  await ativarBloqueio(page, "482915");
  await expect(page.locator("#toast")).not.toContainText("use o PIN");
  await page.waitForTimeout(400);
  const raw = await rawData(page);
  expect(raw).not.toContain("Segredo de teste");
  expect(raw).toContain('"enc":1');
  // recarregar pede a digital (o autenticador virtual confirma sozinho)
  await page.reload();
  await page.click("nav [data-tab=tx]");
  await expect(page.locator("#view")).toContainText("Segredo de teste");
  // sem a digital, o PIN abre
  await page.evaluate(() => { const i = lockInfo(); delete i.bio; saveLockInfo(i); });
  await page.reload();
  await expect(page.locator("body")).toHaveClass(/locked/);
  await page.fill("#pinIn", "000000"); await page.click("#pinForm button");
  await expect(page.locator("#lockMsg")).toContainText("PIN errado");
  await page.fill("#pinIn", "482915"); await page.click("#pinForm button");
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await page.click("nav [data-tab=tx]");
  await expect(page.locator("#view")).toContainText("Segredo de teste");
});

test("aparelho sem PRF: criptografa e abre só com PIN", async ({ page }) => {
  await comDigital(page, false);
  await ativarBloqueio(page, "739104");
  await expect(page.locator("#toast")).toContainText("use o PIN");
  await page.reload();
  await expect(page.locator("#unlockBtn")).toBeHidden();
  await page.fill("#pinIn", "739104"); await page.click("#pinForm button");
  await page.click("nav [data-tab=tx]");
  await expect(page.locator("#view")).toContainText("Segredo de teste");
  // desativar volta a gravar sem criptografia
  await page.click("nav [data-tab=more]");
  await page.click('[data-act="lockOff"]'); await page.click('[data-cb="0"]');
  await page.waitForTimeout(400);
  expect(await rawData(page)).toContain("Segredo de teste");
});

test("esqueci o PIN: apaga os dados do aparelho", async ({ page }) => {
  await comDigital(page, false);
  await ativarBloqueio(page, "561938");
  await page.reload();
  await page.click("#forgotBtn"); await page.click("#forgotWipe");
  await expect(page.locator("#view")).toContainText("Bem-vindo ao Bolso");
  expect(await page.evaluate(() => localStorage.getItem("bolso-lock"))).toBeNull();
});

test("Apagar dados deste aparelho em Configurações", async ({ page }) => {
  await page.goto("./");
  await page.click('[data-act="startEmpty"]');
  await page.click("nav [data-tab=more]");
  await page.click('[data-act="wipe"]'); await page.click('[data-cb="0"]');
  await expect(page.locator("#view")).toContainText("Bem-vindo ao Bolso");
});

test("bloqueio antigo (só digital) continua abrindo e oferece criar PIN", async ({ page }) => {
  await comDigital(page, true);
  await page.goto("./");
  await page.click('[data-act="startEmpty"]');
  await page.evaluate(async () => { await persistLocal(true); const c = await bioCreate(); localStorage.setItem("bolso-lock", JSON.stringify({ credId: c.credId })); });
  await page.reload();
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  await expect(page.locator("#sheet")).toContainText("Criptografar os dados");
  await page.click('[data-cb="0"]');
  await page.fill("#pinf [name=p1]", "820461"); await page.fill("#pinf [name=p2]", "820461");
  await page.click("#pinf button[type=submit]");
  await expect(page.locator("#toast")).toContainText("Bloqueio ativado");
  await page.waitForTimeout(400);
  expect(await rawData(page)).toContain('"enc":1');
});

test("ativa o bloqueio com muitos dados (vários MB)", async ({ page }) => {
  await page.goto("./");
  await page.click('[data-act="startEmpty"]');
  await page.evaluate(() => { const a = S.cfg.accounts[0].id, c = S.cfg.categories[0].id; for (let k = 0; k < 15000; k++) putItem({ id: "t" + k, type: "exp", amount: 10, desc: "Lançamento fictício " + k, date: "2025-0" + (1 + k % 9) + "-10", accountId: a, catId: c, paid: true }); markChanged(); });
  await page.click("nav [data-tab=more]");
  await page.click('[data-act="lockOn"]');
  await page.fill("#pinf [name=p1]", "482915"); await page.fill("#pinf [name=p2]", "482915");
  await page.click("#pinf button[type=submit]");
  await expect(page.locator("#toast")).toContainText("Bloqueio ativado", { timeout: 15000 });
  await page.waitForTimeout(500);
  expect(await rawData(page)).not.toContain("Lançamento fictício");
  await page.reload();
  await page.fill("#pinIn", "482915"); await page.click("#pinForm button");
  await expect(page.locator("body")).not.toHaveClass(/locked/);
  expect(await page.evaluate(() => allItems().length)).toBe(15000);
});

test("ativação que parou no meio: o PIN abre e os dados passam a ser cifrados", async ({ page }) => {
  await page.goto("./");
  await page.click('[data-act="startEmpty"]');
  await page.evaluate(async () => {
    putItem({ id: "m1", type: "exp", amount: 9, desc: "Dado em texto puro", date: todayStr(), accountId: S.cfg.accounts[0].id, catId: S.cfg.categories[0].id, paid: true });
    await persistLocal(true);
    // como na 1.7.0 com muitos dados: bloqueio salvo, dados ainda sem cifrar
    const raw = crypto.getRandomValues(new Uint8Array(32)), salt = crypto.getRandomValues(new Uint8Array(16));
    saveLockInfo({ v: 2, pin: { salt: b64e(salt), iter: PBKDF2_ITER, ...(await seal(await pinKey("482915", salt, PBKDF2_ITER), raw)) } });
  });
  await page.reload();
  await expect(page.locator("body")).toHaveClass(/locked/);
  await page.fill("#pinIn", "482915"); await page.click("#pinForm button");
  await page.click("nav [data-tab=tx]");
  await expect(page.locator("#view")).toContainText("Dado em texto puro");
  await page.waitForTimeout(500);
  expect(await rawData(page)).not.toContain("Dado em texto puro");
});
