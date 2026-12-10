// Testes com dados fictícios (modo ?demo). Nenhum dado real é usado aqui.
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  // O login do Google não é carregado nos testes.
  await context.route("https://accounts.google.com/**", r => r.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
});

test("abre o modo de demonstração e navega pelas abas", async ({ page }) => {
  const errors = []; page.on("pageerror", e => errors.push(String(e)));
  await page.goto("./?demo");
  await expect(page.locator(".hero .lbl")).toHaveText("Disponível nas contas");
  for (const tab of ["tx", "cards", "lim", "inv", "rep", "more", "home"]) {
    await page.click(`nav [data-tab=${tab}]`);
    await expect(page.locator("#view")).not.toBeEmpty();
  }
  expect(errors).toEqual([]);
});

test("cria um lançamento e ele aparece na lista", async ({ page }) => {
  await page.goto("./?demo");
  await page.click("#fab");
  await page.fill("#txf [name=amount]", "12,34");
  await page.fill("#txf [name=desc]", "Teste automático");
  await page.click("#txf button[type=submit]");
  await page.click("nav [data-tab=tx]");
  await expect(page.locator("#view")).toContainText("Teste automático");
  await expect(page.locator("#view")).toContainText("R$ 12,34");
});

test("sem dados, mostra as boas-vindas", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#view")).toContainText("Bem-vindo ao Bolso");
});

test("saldo que arredonda para zero não mostra sinal de negativo", async ({ page }) => {
  await page.goto("./?demo");
  await expect(page.locator(".hero .lbl")).toHaveText("Disponível nas contas");
  // Formatação: -0 e resíduos de ponto flutuante viram "R$ 0,00".
  const fmt = await page.evaluate(() => [money(-0), money(-0.001), money(0.3-0.2-0.1), fmtInput(-0.001)]);
  for (const t of fmt.slice(0, 3)) expect(t).toBe(money0());
  expect(fmt[3]).toBe("0,00");
  // Na tela: conta fictícia com saldo inicial 0,30 e saídas de 0,20 e 0,10 (dá -2,7e-17 em ponto flutuante).
  await page.evaluate(() => {
    S.cfg.accounts.push({ id: "zero", name: "Conta Zerada", kind: "dia", initial: 0.3 });
    const d = todayStr();
    putItem({ id: "z1", type: "exp", amount: 0.2, desc: "Teste A", date: d, accountId: "zero", paid: true, created: 0 });
    putItem({ id: "z2", type: "exp", amount: 0.1, desc: "Teste B", date: d, accountId: "zero", paid: true, created: 0 });
    render();
  });
  const row = page.locator('.row[data-k="a:zero"] .amt');
  await expect(row).toHaveText(/^R\$\s0,00$/);
});

function money0() { return "R$ 0,00"; }
