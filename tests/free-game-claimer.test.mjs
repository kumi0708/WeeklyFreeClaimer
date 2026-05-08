import test from "node:test";
import assert from "node:assert/strict";

import {
  extractFreeOffers,
  hasFreeTotal,
  isAlreadyOwned,
  needsManualSecurityCheck,
  productSlug,
} from "../free-game-claimer.mjs";

test("productSlug prefers public pageSlug over internal productSlug", () => {
  const element = {
    productSlug: "1185abfe7c554a1e8c528aba37bf3d0f",
    catalogNs: {
      mappings: [{ pageSlug: "firestone-online-idle-rpg-bfd04b" }],
    },
  };

  assert.equal(productSlug(element), "firestone-online-idle-rpg-bfd04b");
});

test("productSlug falls back to custom attribute and urlSlug", () => {
  assert.equal(
    productSlug({
      customAttributes: [{ key: "com.epicgames.app.productSlug", value: "custom-slug" }],
    }),
    "custom-slug",
  );

  assert.equal(productSlug({ urlSlug: "url-slug" }), "url-slug");
});

test("extractFreeOffers returns active free offers with public URLs", () => {
  const payload = {
    data: {
      Catalog: {
        searchStore: {
          elements: [
            {
              title: "Free Game",
              namespace: "ns",
              offerType: "BASE_GAME",
              productSlug: "internal-id",
              catalogNs: { mappings: [{ pageSlug: "free-game-public" }] },
              promotions: {
                promotionalOffers: [
                  {
                    promotionalOffers: [
                      {
                        startDate: "2020-01-01T00:00:00.000Z",
                        endDate: "2999-01-01T00:00:00.000Z",
                        discountSetting: { discountPercentage: 0 },
                      },
                    ],
                  },
                ],
              },
            },
            {
              title: "Not Free",
              urlSlug: "not-free",
              promotions: {
                promotionalOffers: [
                  {
                    promotionalOffers: [
                      {
                        startDate: "2020-01-01T00:00:00.000Z",
                        endDate: "2999-01-01T00:00:00.000Z",
                        discountSetting: { discountPercentage: 50 },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      },
    },
  };

  const offers = extractFreeOffers(payload, "ja");

  assert.equal(offers.length, 1);
  assert.equal(offers[0].title, "Free Game");
  assert.equal(offers[0].url, "https://store.epicgames.com/ja/p/free-game-public");
});

test("hasFreeTotal detects free checkout markers", () => {
  assert.equal(hasFreeTotal("合計 ¥0"), true);
  assert.equal(hasFreeTotal("合計 0円"), true);
  assert.equal(hasFreeTotal("Total Free"), true);
  assert.equal(hasFreeTotal("Total ¥1,000"), false);
});

test("needsManualSecurityCheck detects Cloudflare and ignores normal pages", async () => {
  const cloudflarePage = {
    locator() {
      return {
        async innerText() {
          return "あともう1ステップ 続続するにはセキュリティチェックを完了してください Cloudflare";
        },
      };
    },
  };

  const normalPage = {
    locator() {
      return {
        async innerText() {
          return "ストア 商品ページ 入手";
        },
      };
    },
  };

  assert.equal(await needsManualSecurityCheck(cloudflarePage), true);
  assert.equal(await needsManualSecurityCheck(normalPage), false);
});

test("isAlreadyOwned detects owned library states", async () => {
  const ownedPage = {
    locator() {
      return {
        async innerText() {
          return "ストア ライブラリに所有";
        },
      };
    },
  };

  const availablePage = {
    locator() {
      return {
        async innerText() {
          return "ストア 入手 無料";
        },
      };
    },
  };

  assert.equal(await isAlreadyOwned(ownedPage), true);
  assert.equal(await isAlreadyOwned(availablePage), false);
});
