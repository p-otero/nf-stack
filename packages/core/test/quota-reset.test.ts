import { describe, expect, test } from "bun:test";
import { isQuotaFailure, parseQuotaReset, routeVendor } from "../src/index.ts";
import type { QuotaReset } from "../src/index.ts";

const NOW = new Date("2026-12-06T10:00:00.000Z");

describe("quota failure detection", () => {
  test("the quota failure class always counts", () => {
    expect(isQuotaFailure("quota", null)).toBe(true);
    expect(isQuotaFailure("throttled", "429 Too Many Requests")).toBe(false);
  });

  test("known provider 429 bodies count without the failure class", () => {
    expect(
      isQuotaFailure(
        null,
        '{"error":{"code":"1308","message":"Your limit will reset at 2026-12-07 06:54:00"}}',
      ),
    ).toBe(true);
    expect(isQuotaFailure(null, "429: Usage limit reached for 5 hour")).toBe(true);
    expect(
      isQuotaFailure(null, '{"error":{"type":"insufficient_quota","message":"quota exceeded"}}'),
    ).toBe(true);
    expect(isQuotaFailure(null, "You have hit your ChatGPT usage limit (plus plan).")).toBe(true);
  });

  test("a plain rate limit is throttling, not quota", () => {
    expect(isQuotaFailure(null, "429 Too Many Requests. Please slow down.")).toBe(false);
    expect(isQuotaFailure(null, "Rate limit reached for requests")).toBe(false);
  });
});

describe("provider reset parsing", () => {
  test("zai says UTC+8 and NF normalises it to UTC", () => {
    const detail =
      '{"error":{"code":"1308","message":"Your limit will reset at 2026-12-07 06:54:00"}}';
    expect(
      parseQuotaReset({ providerInstanceId: "pi", model: "zai/glm-5.3", detail, now: NOW }),
    ).toEqual({ reset_at: "2026-12-06T22:54:00.000Z", provider: "zai" });
  });

  test("the observed zai 429 text without seconds parses too", () => {
    const detail =
      "429: Usage limit reached for 5 hour, your limit will reset at 2026-12-07 06:54.";
    expect(
      parseQuotaReset({ providerInstanceId: "pi", model: "zai/glm-5.3", detail, now: NOW }),
    ).toEqual({ reset_at: "2026-12-06T22:54:00.000Z", provider: "zai" });
  });

  test("a zai instant that carries Z or an offset is used as written", () => {
    const utc =
      '{"error":{"code":"1308","message":"Your 5-hour usage limit will reset at 2026-12-07T06:54:00Z"}}';
    expect(
      parseQuotaReset({ providerInstanceId: "pi", model: "zai/glm-5.3", detail: utc, now: NOW }),
    ).toEqual({ reset_at: "2026-12-07T06:54:00.000Z", provider: "zai" });

    const offset =
      '{"error":{"code":"1308","message":"Your 5-hour usage limit will reset at 2026-12-07T14:54:00+08:00"}}';
    expect(
      parseQuotaReset({ providerInstanceId: "pi", model: "zai/glm-5.3", detail: offset, now: NOW }),
    ).toEqual({ reset_at: "2026-12-07T06:54:00.000Z", provider: "zai" });
  });

  test("a code 1308 body is read on any route the model arrived through", () => {
    const detail =
      '429 Too Many Requests: {"error":{"code":"1308","message":"5-hour limit resets at 2026-12-07 06:54:00"}}';
    expect(
      parseQuotaReset({
        providerInstanceId: "pi",
        model: "opencode-go/glm-5.3-flash",
        detail,
        now: NOW,
      }),
    ).toEqual({ reset_at: "2026-12-06T22:54:00.000Z", provider: "zai" });
  });

  test("OpenAI and Codex absolute resets parse as written", () => {
    expect(
      parseQuotaReset({
        providerInstanceId: "pi",
        model: "openai-codex/gpt-6-luna",
        detail: "You have hit your usage limit. Resets at 2026-12-06T12:30:00Z.",
        now: NOW,
      }),
    ).toEqual({ reset_at: "2026-12-06T12:30:00.000Z", provider: "openai" });
  });

  test("OpenAI and Codex relative resets add to the failure time", () => {
    expect(
      parseQuotaReset({
        providerInstanceId: "pi",
        model: "openai-codex/gpt-6-luna",
        detail: "Usage limit reached. Please try again in 1 hour 23 minutes.",
        now: NOW,
      }),
    ).toEqual({ reset_at: "2026-12-06T11:23:00.000Z", provider: "openai" });
    expect(
      parseQuotaReset({
        providerInstanceId: "pi",
        model: "openai/gpt-6.1-sol",
        detail: "Rate limit reached for requests. Please try again in 1.5s.",
        now: NOW,
      }),
    ).toEqual({ reset_at: "2026-12-06T10:00:01.500Z", provider: "openai" });
  });

  test("a bare clock time or an unknown provider stays unparseable", () => {
    expect(
      parseQuotaReset({
        providerInstanceId: "pi",
        model: "openai-codex/gpt-6-luna",
        detail: "You have hit your usage limit. Try again at 10:48 PM.",
        now: NOW,
      }),
    ).toBeNull();
    expect(
      parseQuotaReset({
        providerInstanceId: "claudeAgent",
        model: "claude-sonnet-5-5",
        detail: "Usage limit reached. Try again in 1 hour.",
        now: NOW,
      }),
    ).toBeNull();
  });

  test("the route vendor is the model prefix, or the provider of a bare model id", () => {
    expect(routeVendor("pi", "zai/glm-5.3")).toBe("zai");
    expect(routeVendor("openai", "gpt-6-luna")).toBe("openai");
  });
});

interface BoundedResetCase {
  name: string;
  model: string;
  detail: string;
  expected: QuotaReset | null;
}

const BOUNDED_RESET_CASES: readonly BoundedResetCase[] = [
  {
    name: "a reset in 2126 is ignored",
    model: "zai/glm-5.3",
    detail: '{"error":{"code":"1308","message":"Your limit will reset at 2126-12-07 18:00:00"}}',
    expected: null,
  },
  {
    name: "a reset 36 days ahead is ignored",
    model: "zai/glm-5.3",
    detail: '{"error":{"code":"1308","message":"Your limit will reset at 2027-01-11 18:00:00"}}',
    expected: null,
  },
  {
    name: "a reset 34 days ahead still counts",
    model: "zai/glm-5.3",
    detail: '{"error":{"code":"1308","message":"Your limit will reset at 2027-01-09 18:00:00"}}',
    expected: { reset_at: "2027-01-09T10:00:00.000Z", provider: "zai" },
  },
  {
    name: "a reset that is already past is ignored",
    model: "zai/glm-5.3",
    detail: '{"error":{"code":"1308","message":"Your limit will reset at 2026-12-05 06:54:00"}}',
    expected: null,
  },
  {
    name: "a UTC suffix is used as written, not as UTC+8",
    model: "zai/glm-5.3",
    detail:
      '{"error":{"code":"1308","message":"Your limit will reset at 2026-12-10 07:18:02 UTC"}}',
    expected: { reset_at: "2026-12-10T07:18:02.000Z", provider: "zai" },
  },
  {
    name: "a GMT suffix is used as written, not as UTC+8",
    model: "zai/glm-5.3",
    detail:
      '{"error":{"code":"1308","message":"Your limit will reset at 2026-12-10 07:18:02 GMT"}}',
    expected: { reset_at: "2026-12-10T07:18:02.000Z", provider: "zai" },
  },
  {
    name: "a word starting with z is not a zone, so the time stays UTC+8",
    model: "zai/glm-5.3",
    detail: "Your 5-hour usage limit will reset at 2026-12-10 07:18:02 zai time",
    expected: { reset_at: "2026-12-09T23:18:02.000Z", provider: "zai" },
  },
  {
    name: "the earliest future date wins over an earlier past one",
    model: "zai/glm-5.3",
    detail:
      "Your last reset at 2026-12-05 06:00:00 UTC is spent; your next reset at 2026-12-07 06:54:00 UTC.",
    expected: { reset_at: "2026-12-07T06:54:00.000Z", provider: "zai" },
  },
  {
    name: "a code 1308 body on an OpenAI route falls through to its retry hint",
    model: "openai/gpt-6.1-sol",
    detail: '429 Too Many Requests: {"error":{"code":"1308","message":"try again in 3h"}}',
    expected: { reset_at: "2026-12-06T13:00:00.000Z", provider: "openai" },
  },
];

describe("bounded and zone-aware resets", () => {
  for (const resetCase of BOUNDED_RESET_CASES) {
    test(resetCase.name, () => {
      expect(
        parseQuotaReset({
          providerInstanceId: "pi",
          model: resetCase.model,
          detail: resetCase.detail,
          now: NOW,
        }),
      ).toEqual(resetCase.expected);
    });
  }
});
