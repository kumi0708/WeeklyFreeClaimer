import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const API_URL = "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions";
const DEFAULT_LOCALE = "ja";
const DEFAULT_COUNTRY = "JP";
const PROFILE_DIR = resolve("browser-profile");
const REMOTE_CHROME_PROFILE_DIR = resolve("chrome-remote-profile");
const REMOTE_DEBUGGING_PORT = 9222;
const USER_CHROME_PROFILE_DIR = process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, "Google", "Chrome", "User Data")
  : null;

function parseArgs(argv) {
  const args = {
    locale: DEFAULT_LOCALE,
    country: DEFAULT_COUNTRY,
    open: false,
    claim: false,
    claimCdp: false,
    startRemoteChrome: false,
    closeRemoteChrome: false,
    userChromeProfile: false,
    headless: false,
    menu: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--locale") args.locale = argv[++index] ?? args.locale;
    else if (arg === "--country") args.country = argv[++index] ?? args.country;
    else if (arg === "--open") args.open = true;
    else if (arg === "--claim") args.claim = true;
    else if (arg === "--claim-user-chrome") {
      args.claim = true;
      args.userChromeProfile = true;
    }
    else if (arg === "--claim-cdp") {
      args.claim = true;
      args.claimCdp = true;
    }
    else if (arg === "--start-remote-chrome") args.startRemoteChrome = true;
    else if (arg === "--close-remote-chrome") args.closeRemoteChrome = true;
    else if (arg === "--headless") args.headless = true;
    else if (arg === "--menu") args.menu = true;
    else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`不明なオプションです: ${arg}`);
    }
  }

  return args;
}

function printHelp() {
  console.log(`Weekly Free Claimer

使い方:
  node free-game-claimer.mjs [options]

オプション:
  --open              現在無料配布中の商品ページを既定ブラウザで開きます。
  --claim             Playwright のブラウザで無料取得を進めます。
  --claim-user-chrome 普段使いの Chrome プロファイルで無料取得を進めます。
  --start-remote-chrome 操作用Chromeを起動します。
  --close-remote-chrome 操作用Chromeを閉じます。
  --claim-cdp         起動済みの操作用Chromeに接続して無料取得を進めます。
  --headless          Playwright のブラウザを非表示で実行します。
  --menu              日本語メニューを表示します。
  --locale <locale>   ストアの言語設定です。既定値: ja
  --country <code>    ストアの国設定です。既定値: JP
`);
}

async function fetchPromotions(locale, country) {
  const url = new URL(API_URL);
  url.searchParams.set("locale", locale);
  url.searchParams.set("country", country);
  url.searchParams.set("allowCountries", country);

  const response = await fetch(url, {
    headers: {
      "accept": "application/json",
      "user-agent": "WeeklyFreeClaimer/1.0 (+local user automation)",
    },
  });

  if (!response.ok) {
    throw new Error(`ストアAPIがエラーを返しました: ${response.status} ${response.statusText}`);
  }

  return response.json();
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function firstValue(object, keys) {
  for (const key of keys) {
    if (object[key]) return object[key];
  }
  return null;
}

export function productSlug(element) {
  for (const mapping of element.catalogNs?.mappings ?? []) {
    if (mapping.pageSlug) return String(mapping.pageSlug).replace(/^\/+|\/+$/g, "");
  }

  for (const attribute of element.customAttributes ?? []) {
    if (attribute.key === "com.epicgames.app.productSlug" && attribute.value) {
      return String(attribute.value).replace(/^\/+|\/+$/g, "");
    }
  }

  const catalogSlug = firstValue(element, ["urlSlug", "productSlug"]);
  if (catalogSlug && catalogSlug !== "[]") return String(catalogSlug).replace(/^\/+|\/+$/g, "");

  return null;
}

function activeFreePromotions(element) {
  const groups = element.promotions?.promotionalOffers ?? [];
  const now = new Date();
  return groups
    .flatMap((group) => group.promotionalOffers ?? [])
    .filter((promotion) => promotion.discountSetting?.discountPercentage === 0)
    .filter((promotion) => {
      const start = parseDate(promotion.startDate);
      const end = parseDate(promotion.endDate);
      return (!start || start <= now) && (!end || now <= end);
    });
}

export function extractFreeOffers(payload, locale) {
  const elements = payload.data?.Catalog?.searchStore?.elements ?? [];
  const offers = [];

  for (const element of elements) {
    const slug = productSlug(element);
    if (!slug) continue;

    const promotions = activeFreePromotions(element);
    if (promotions.length === 0) continue;

    const promotion = promotions[0];
    offers.push({
      title: element.title ?? slug,
      url: `https://store.epicgames.com/${locale}/p/${slug}`,
      namespace: element.namespace ?? "",
      productSlug: slug,
      offerType: element.offerType ?? "",
      startDate: promotion.startDate ?? null,
      endDate: promotion.endDate ?? null,
    });
  }

  return offers.sort((a, b) => a.title.localeCompare(b.title, locale));
}

function printOffers(offers) {
  offers.forEach((offer, index) => {
    const until = offer.endDate ? ` 期限: ${offer.endDate}` : "";
    console.log(`${index + 1}. ${offer.title}${until}`);
    console.log(`   ${offer.url}`);
  });
}

function openInDefaultBrowser(url) {
  const command = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, args, { detached: true, stdio: "ignore", shell: false });
  child.unref();
}

async function startRemoteChrome() {
  if (process.platform !== "win32") {
    throw new Error("操作用Chromeの自動起動はWindowsのみ対応です。");
  }

  const chromePath = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  if (!existsSync(chromePath)) {
    throw new Error("Chrome が見つかりませんでした。C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe を確認してください。");
  }

  if (!existsSync(REMOTE_CHROME_PROFILE_DIR)) await mkdir(REMOTE_CHROME_PROFILE_DIR, { recursive: true });

  const args = [
    `--remote-debugging-port=${REMOTE_DEBUGGING_PORT}`,
    `--user-data-dir=${REMOTE_CHROME_PROFILE_DIR}`,
    "--no-first-run",
    "--new-window",
    "https://store.epicgames.com/ja/",
  ];
  const child = spawn(chromePath, args, {
    detached: true,
    stdio: "ignore",
    shell: false,
  });
  child.unref();

  console.log("操作用Chromeを起動しました。");
  console.log("このChromeでストアにログインし、セキュリティチェックが出たら手動で完了してください。");
  console.log("準備できたらメニュー4で取得を開始してください。");
}

async function claimWithPlaywright(offers, headless, userChromeProfile) {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (error) {
    throw new Error("Playwright がインストールされていません。実行してください: npm.cmd install && npx.cmd playwright install chromium");
  }

  if (!userChromeProfile && !existsSync(PROFILE_DIR)) await mkdir(PROFILE_DIR, { recursive: true });

  const context = await launchClaimContext(chromium, headless, userChromeProfile);
  const page = context.pages()[0] ?? await context.newPage();

  try {
    for (const offer of offers) {
      console.log(`\n開いています: ${offer.title}`);
      await page.goto(offer.url, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await waitForNetworkIdle(page);
      if (!(await handleManualSecurityCheck(page, offer))) continue;
      if (await skipIfAlreadyOwned(page, offer)) continue;

      if (await needsManualLogin(page)) {
        console.log("ログインが必要です。ブラウザでログインを完了してから、この画面で Enter を押してください。");
        await waitForEnter();
        await waitForNetworkIdle(page);
        if (!(await handleManualSecurityCheck(page, offer))) continue;
        if (await skipIfAlreadyOwned(page, offer)) continue;
      }

      if ((await clickGetOrContinue(page)) === "owned") {
        console.log(`${offer.title}: すでに取得済みのためスキップします。`);
        continue;
      }
      await waitForNetworkIdle(page);
      if (!(await handleManualSecurityCheck(page, offer))) continue;
      await finishFreeOrder(page, offer);
    }
  } finally {
    await context.close();
  }
}

async function claimWithRemoteChrome(offers) {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (error) {
    throw new Error("Playwright がインストールされていません。実行してください: npm.cmd install && npx.cmd playwright install chromium");
  }

  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${REMOTE_DEBUGGING_PORT}`);
  } catch (error) {
    console.log("操作用Chromeが起動していないため、いま起動します。");
    await startRemoteChrome();
    await waitForRemoteChromeReady();
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${REMOTE_DEBUGGING_PORT}`);
  }

  const context = browser.contexts()[0] ?? await browser.newContext();
  const page = context.pages()[0] ?? await context.newPage();

  try {
    for (const offer of offers) {
      console.log(`\n開いています: ${offer.title}`);
      await page.goto(offer.url, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await waitForNetworkIdle(page);
      if (!(await handleManualSecurityCheck(page, offer))) continue;
      if (await skipIfAlreadyOwned(page, offer)) continue;

      if (await needsManualLogin(page)) {
        console.log("ログインが必要です。操作用Chromeでログインを完了してから、この画面で Enter を押してください。");
        await waitForEnter();
        await waitForNetworkIdle(page);
        if (!(await handleManualSecurityCheck(page, offer))) continue;
        if (await skipIfAlreadyOwned(page, offer)) continue;
      }

      if ((await clickGetOrContinue(page)) === "owned") {
        console.log(`${offer.title}: すでに取得済みのためスキップします。`);
        continue;
      }
      await waitForNetworkIdle(page);
      if (!(await handleManualSecurityCheck(page, offer))) continue;
      await finishFreeOrder(page, offer);
    }
  } finally {
    await browser.close();
  }
}

async function waitForRemoteChromeReady() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${REMOTE_DEBUGGING_PORT}/json/version`);
      if (response.ok) return;
    } catch {
      // Chrome is still starting.
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }

  throw new Error("操作用Chromeの起動待ちがタイムアウトしました。Chromeが開いているか確認してください。");
}

async function closeRemoteChromeIfRunning() {
  let closed = false;
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    await forceCloseRemoteChromeProcess();
    return;
  }

  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${REMOTE_DEBUGGING_PORT}`);
  } catch {
    await forceCloseRemoteChromeProcess();
    return;
  }

  try {
    await browser.close();
    closed = true;
  } catch {
    // Browser may already be closing.
  }

  await forceCloseRemoteChromeProcess();
  if (closed) console.log("操作用Chromeを閉じました。");
}

function forceCloseRemoteChromeProcess() {
  if (process.platform !== "win32") return Promise.resolve();

  const escapedProfile = REMOTE_CHROME_PROFILE_DIR.replace(/'/g, "''");
  const command = [
    "$matches = Get-CimInstance Win32_Process -Filter \"Name = 'chrome.exe'\" |",
    "Where-Object {",
    `$_.CommandLine -like '*--remote-debugging-port=${REMOTE_DEBUGGING_PORT}*' -or`,
    `$_.CommandLine -like '*${escapedProfile}*'`,
    "};",
    "foreach ($process in $matches) {",
    "Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue",
    "}",
  ].join(" ");

  return new Promise((resolvePromise) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
      stdio: "ignore",
      shell: false,
    });
    child.on("error", () => resolvePromise());
    child.on("exit", () => resolvePromise());
  });
}

async function launchClaimContext(chromium, headless, userChromeProfile) {
  const options = {
    headless,
    locale: "ja-JP",
    viewport: { width: 1366, height: 900 },
  };

  if (userChromeProfile) {
    if (process.platform !== "win32" || !USER_CHROME_PROFILE_DIR) {
      throw new Error("普段使いChromeプロファイルは、このWindows環境でのみ利用できます。");
    }

    console.log("普段使いの Chrome プロファイルで起動します。");
    console.log("起動に失敗する場合は、開いている Chrome をすべて閉じてからもう一度実行してください。");
    try {
      return await chromium.launchPersistentContext(USER_CHROME_PROFILE_DIR, {
        ...options,
        channel: "chrome",
        args: ["--profile-directory=Default"],
      });
    } catch (error) {
      throw new Error(
        "普段使いの Chrome を操作用に起動できませんでした。Chromeが起動中だとプロファイルがロックされます。Chromeをすべて閉じてから再実行してください。\n" +
          "それでも失敗する場合、Chrome側の制限でDefaultプロファイルを外部操作できません。メニューの3を使ってください。\n" +
          `詳細: ${error.message}`,
      );
    }
  }

  if (process.platform === "win32") {
    try {
      console.log("通常の Chrome で起動します。");
      return await chromium.launchPersistentContext(PROFILE_DIR, {
        ...options,
        channel: "chrome",
      });
    } catch (error) {
      console.log("通常の Chrome を起動できなかったため、Playwright の Chromium に切り替えます。");
    }
  }

  return chromium.launchPersistentContext(PROFILE_DIR, options);
}

async function waitForNetworkIdle(page) {
  try {
    await page.waitForLoadState("networkidle", { timeout: 10_000 });
  } catch {
    // Store pages can keep analytics connections open; the loaded DOM is enough for button search.
  }
}

async function needsManualLogin(page) {
  const names = ["サインイン", "Sign In", "ログイン", "Log In"];
  for (const name of names) {
    const control = page.getByRole("link", { name }).or(page.getByRole("button", { name })).first();
    try {
      if (await control.isVisible({ timeout: 1_500 })) return true;
    } catch {
      continue;
    }
  }
  return false;
}

async function handleManualSecurityCheck(page, offer = null) {
  if (!(await needsManualSecurityCheck(page))) return true;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    console.log("セキュリティチェックが表示されています。ブラウザで「私はロボットではありません」を完了してください。");
    console.log("完了してページが進んだら、この画面で Enter を押してください。");
    await waitForEnter();
    await waitForNetworkIdle(page);
    if (!(await needsManualSecurityCheck(page))) return true;
  }

  console.log("セキュリティチェックがループしています。Playwright の自動ブラウザでは続行できません。");
  if (offer) {
    console.log(`通常ブラウザで開きます。手動で入手してください: ${offer.title}`);
    openInDefaultBrowser(offer.url);
  }
  return false;
}

export async function needsManualSecurityCheck(page) {
  const markers = [
    "私はロボットではありません",
    "セキュリティチェック",
    "Cloudflare",
    "あともう1ステップ",
    "Just a moment",
    "Verify you are human",
    "Checking your browser",
  ];

  try {
    const bodyText = await page.locator("body").innerText({ timeout: 5_000 });
    return markers.some((marker) => bodyText.includes(marker));
  } catch {
    return false;
  }
}

async function skipIfAlreadyOwned(page, offer) {
  if (!(await isAlreadyOwned(page))) return false;

  console.log(`${offer.title}: すでに取得済みのためスキップします。`);
  return true;
}

export async function isAlreadyOwned(page) {
  const markers = [
    "ライブラリ内",
    "ライブラリにあります",
    "ライブラリに所有",
    "ライブラリ所有",
    "ライブラリへ移動",
    "ライブラリで表示",
    "ライブラリを見る",
    "ライブラリに移動",
    "所有済み",
    "取得済み",
    "購入済み",
    "すでに所有",
    "すでにライブラリ",
    "この製品はライブラリ",
    "Owned",
    "In Library",
    "Already in Library",
    "View in Library",
    "Go to Library",
    "Launch",
    "Owned by you",
    "Unavailable",
  ];

  try {
    const bodyText = await page.locator("body").innerText({ timeout: 5_000 });
    const normalized = bodyText.replace(/\s+/g, " ").toLowerCase();
    return markers.some((marker) => normalized.includes(marker.toLowerCase()));
  } catch {
    return false;
  }
}

async function clickGetOrContinue(page) {
  if (await isAlreadyOwned(page)) return "owned";

  const names = ["入手", "取得", "購入する", "Get", "Add To Cart", "Continue", "続ける"];
  for (const name of names) {
    const button = page.getByRole("button", { name }).first();
    try {
      if (await button.isEnabled({ timeout: 5_000 })) {
        await button.click();
        return;
      }
    } catch {
      continue;
    }
  }

  if (await isAlreadyOwned(page)) return "owned";
  await printPageTextExcerpt(page);
  throw new Error("商品ページで入手/購入ボタンが見つかりませんでした。");
}

async function printPageTextExcerpt(page) {
  try {
    const text = await page.locator("body").innerText({ timeout: 5_000 });
    const excerpt = text.replace(/\s+/g, " ").slice(0, 800);
    console.log("ボタン検出に失敗しました。ページ本文の抜粋:");
    console.log(excerpt);
  } catch {
    console.log("ボタン検出に失敗しました。ページ本文も取得できませんでした。");
  }
}

async function finishFreeOrder(page, offer) {
  await waitForNetworkIdle(page);
  if (!(await handleManualSecurityCheck(page, offer))) return;

  const bodyText = await page.locator("body").innerText({ timeout: 30_000 });
  const lowerText = bodyText.toLowerCase();
  const manualMarkers = ["captcha", "2fa", "two-factor", "payment method", "支払い方法", "二段階認証"];
  if (manualMarkers.some((marker) => lowerText.includes(marker.toLowerCase()))) {
    console.log(`${offer.title}: 手動対応が必要です。ブラウザをその画面のままにします。`);
    return;
  }

  if (!hasFreeTotal(bodyText)) {
    console.log(`${offer.title}: 無料のチェックアウトに見えないため、最終注文クリックをスキップしました。`);
    return;
  }

  const names = ["注文する", "購入を確定", "Place Order", "Confirm Purchase"];
  for (const name of names) {
    const button = page.getByRole("button", { name }).first();
    try {
      if (await button.isEnabled({ timeout: 10_000 })) {
        await button.click();
        console.log(`無料注文を送信しました: ${offer.title}`);
        await closeSuccessDialog(page);
        return;
      }
    } catch {
      continue;
    }
  }

  console.log(`${offer.title}: 最終注文ボタンが見つかりませんでした。ブラウザで手動確認してください。`);
}

async function closeSuccessDialog(page) {
  try {
    await page.waitForLoadState("networkidle", { timeout: 10_000 });
  } catch {
    // The success modal can appear while background requests are still active.
  }

  const successMarkers = ["完全にあなたのものです", "ご注文いただきありがとうございます", "It's Yours", "Thank you"];
  const bodyText = await page.locator("body").innerText({ timeout: 15_000 }).catch(() => "");
  if (!successMarkers.some((marker) => bodyText.includes(marker))) return;

  const buttonNames = ["閲覧を続ける", "Continue Browsing", "閉じる", "Close"];
  for (const name of buttonNames) {
    const button = page.getByRole("button", { name }).first();
    try {
      if (await button.isVisible({ timeout: 2_000 })) {
        await button.click();
        return;
      }
    } catch {
      continue;
    }
  }

  try {
    await page.keyboard.press("Escape");
  } catch {
    // Leaving the dialog open is not fatal; the next product navigation can still continue.
  }
}

export function hasFreeTotal(text) {
  const normalized = text.replace(/\s+/g, " ").toLowerCase();
  return ["¥0", "￥0", "0円", "無料", "free", "$0.00", "€0.00"].some((marker) =>
    normalized.includes(marker.toLowerCase()),
  );
}

function waitForEnter() {
  return new Promise((resolvePromise) => {
    process.stdin.resume();
    process.stdin.once("data", () => resolvePromise());
  });
}

async function runMenu() {
  const rl = createInterface({ input, output });

  try {
    while (true) {
      console.clear();
      console.log("Weekly Free Claimer");
      console.log("");
      console.log("1. 現在の無料ゲームを一覧表示");
      console.log("2. 無料ゲームページをブラウザで開く");
      console.log("3. 初回ログイン用Chromeを起動する");
      console.log("4. 起動済みChromeで取得する");
      console.log("5. 終了");
      console.log("");

      const choice = (await rl.question("1-5 を選んでください: ")).trim();
      console.log("");

      if (choice === "1") {
        await runList({ locale: DEFAULT_LOCALE, country: DEFAULT_COUNTRY, open: false, claim: false, headless: false, userChromeProfile: false });
        await rl.question("\nEnter でメニューに戻ります。");
      } else if (choice === "2") {
        await runList({ locale: DEFAULT_LOCALE, country: DEFAULT_COUNTRY, open: true, claim: false, headless: false, userChromeProfile: false });
        await rl.question("\nEnter でメニューに戻ります。");
      } else if (choice === "3") {
        await startRemoteChrome();
        await rl.question("\nEnter でメニューに戻ります。");
      } else if (choice === "4") {
        await runList({ locale: DEFAULT_LOCALE, country: DEFAULT_COUNTRY, open: false, claim: true, headless: false, userChromeProfile: false, claimCdp: true });
        await rl.question("\nEnter でメニューに戻ります。");
      } else if (choice === "5") {
        await closeRemoteChromeIfRunning();
        return;
      }
    }
  } finally {
    rl.close();
  }
}

function installPlaywrightBrowser() {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("npx.cmd", ["playwright", "install", "chromium"], {
      stdio: "inherit",
      shell: false,
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`Playwright ブラウザのインストールに失敗しました。終了コード: ${code}`));
    });
  });
}

async function runList(args) {
  const payload = await fetchPromotions(args.locale, args.country);
  const offers = extractFreeOffers(payload, args.locale);

  if (offers.length === 0) {
    console.log("現在無料配布中の商品は見つかりませんでした。");
    return;
  }

  printOffers(offers);

  if (args.open) {
    for (const offer of offers) openInDefaultBrowser(offer.url);
  }

  if (args.claim) {
    if (args.claimCdp) await claimWithRemoteChrome(offers);
    else await claimWithPlaywright(offers, args.headless, args.userChromeProfile);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.startRemoteChrome) {
    await startRemoteChrome();
    return;
  }

  if (args.closeRemoteChrome) {
    await closeRemoteChromeIfRunning();
    return;
  }

  if (args.menu) {
    await runMenu();
    return;
  }

  await runList(args);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
