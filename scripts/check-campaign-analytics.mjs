import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../src/main.js", import.meta.url), "utf8")
  .split("function setupMenu()")[0].replace(/^import .*;$/gm, "");
const tagged = "?utm_source=google&utm_medium=organic&utm_campaign=google_business_profile";

function page({ path = "/", search = "", referrer = "", storage = new Map() } = {}) {
  const events = [];
  const window = { location: { pathname: path, search }, matchMedia: () => ({ matches: false }) };
  const document = { referrer, documentElement: { classList: { add() {} } }, body: { dataset: {} } };
  const sessionStorage = { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) };
  const context = vm.createContext({ window, document, sessionStorage, URLSearchParams, URL,
    trackVercelAnalytics: (name, props) => events.push(JSON.parse(JSON.stringify([name, props]))) });
  vm.runInContext(source + "\npersistCampaign();", context);
  return { events, run: (code) => vm.runInContext(code, context), storage };
}

test("exact Business Profile visit is attributed once, including after navigation and refresh", () => {
  const first = page({ search: tagged });
  assert.deepEqual(first.events, [["google_business_profile_landing", {
    campaign_name: "google_business_profile", campaign_landing_path: "/"
  }]]);
  assert.deepEqual(page({ search: tagged, storage: first.storage }).events, []);
  const follow = page({ path: "/contact/", storage: first.storage });
  follow.run('track("form_submit_success", { ...campaignProperties(), form_type: "quote" })');
  follow.run('track("mobile_sticky_call_click", { ...campaignProperties(), CTA_position: "sticky" })');
  assert.deepEqual(follow.events.map(([name, props]) => [name, props.campaign_name, props.campaign_landing_path]), [
    ["form_submit_success", "google_business_profile", "/"],
    ["mobile_sticky_call_click", "google_business_profile", "/"]
  ]);
});

test("organic traffic without the profile campaign and unrelated tags are not profile visits", () => {
  assert.deepEqual(page({ referrer: "https://www.google.com/" }).events, []);
  assert.deepEqual(page({ search: "?utm_source=google&utm_medium=paid&utm_campaign=google_business_profile" }).events, []);
  assert.deepEqual(page({ search: "?utm_source=google&utm_medium=organic" }).events, []);
});

test("an explicitly new campaign gets its own landing and leaves non-profile events intact", () => {
  const ai = page({ path: "/resources/", referrer: "https://chatgpt.com/" });
  assert.equal(ai.events[0][0], "ai_referral_landing");
  const gbp = page({ search: tagged, storage: ai.storage });
  assert.equal(gbp.events[0][1].campaign_landing_path, "/");
  const paid = page({ path: "/services/", search: "?utm_source=google&utm_medium=paid&utm_campaign=example", storage: gbp.storage });
  paid.run('track("phone_click", { ...campaignProperties(), CTA_position: "utility" })');
  assert.equal(paid.events[0][1].campaign_name, undefined);
  assert.equal(paid.events[0][1].CTA_position, "utility");
});
