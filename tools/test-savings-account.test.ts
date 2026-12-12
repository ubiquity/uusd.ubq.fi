import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { SavingsAccountComponent } from "../src/components/savings-account-component.ts";

class MockElement extends EventTarget {
  hidden = false;
  disabled = false;
  value = "";
  textContent = "";
  href = "";
  attributes = new Map<string, string>();
  classes = new Set<string>();
  classList = {
    toggle: (name: string, isActive: boolean) => {
      if (isActive) this.classes.add(name);
      else this.classes.delete(name);
    },
  };

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  click(): void {
    this.dispatchEvent(new Event("click"));
  }
}

function createNavigation(overrides = {}) {
  const service = {
    deposit: async (_amount: bigint, _progress: (message: string) => void) => ({ hash: "0x1234" as const, tokenId: 42n }),
    withdraw: async (_id: bigint, _progress: (message: string) => void) => ({ hash: "0x5678" as const }),
    hasPendingDeposit: () => false,
    hasSubmittedTransaction: () => false,
    cancelPendingDeposit: () => {},
    getLatestPosition: () => "",
    ...overrides,
  };
  const elements = {
    exchangeViewButton: new MockElement(),
    savingsViewButton: new MockElement(),
    exchangeNavigation: new MockElement(),
    exchangeForm: new MockElement(),
    savingsView: new MockElement(),
    savingsAmount: new MockElement(),
    savingsPositionId: new MockElement(),
    savingsDepositButton: new MockElement(),
    savingsWithdrawButton: new MockElement(),
    savingsCancelButton: new MockElement(),
    savingsStatus: new MockElement(),
    savingsTransaction: new MockElement(),
  };
  const root = {
    getElementById: (id: string) => elements[id as keyof typeof elements] ?? null,
  } as unknown as Pick<Document, "getElementById">;
  new SavingsAccountComponent(service, root);
  return elements;
}

describe("savings account navigation", () => {
  test("keeps the existing exchange selected initially", () => {
    const elements = createNavigation();
    expect(elements.exchangeNavigation.hidden).toBe(false);
    expect(elements.exchangeForm.hidden).toBe(false);
    expect(elements.savingsView.hidden).toBe(true);
    expect(elements.exchangeViewButton.attributes.get("aria-pressed")).toBe("true");
    expect(elements.savingsViewButton.attributes.get("aria-pressed")).toBe("false");
    expect(elements.exchangeViewButton.classes.has("active")).toBe(true);
    expect(elements.savingsViewButton.classes.has("active")).toBe(false);
  });

  test("opens savings without invoking the exchange direction buttons", () => {
    const elements = createNavigation();
    elements.savingsViewButton.click();
    expect(elements.exchangeNavigation.hidden).toBe(true);
    expect(elements.exchangeForm.hidden).toBe(true);
    expect(elements.savingsView.hidden).toBe(false);
    expect(elements.exchangeViewButton.attributes.get("aria-pressed")).toBe("false");
    expect(elements.savingsViewButton.attributes.get("aria-pressed")).toBe("true");
    expect(elements.exchangeViewButton.classes.has("active")).toBe(false);
    expect(elements.savingsViewButton.classes.has("active")).toBe(true);
  });

  test("repeated visits restore the same exchange form without clearing state", () => {
    const elements = createNavigation();
    elements.exchangeForm.setAttribute("data-existing-state", "sell-amount");
    for (let index = 0; index < 3; index++) {
      elements.savingsViewButton.click();
      elements.savingsViewButton.click();
      elements.exchangeViewButton.click();
      expect(elements.exchangeNavigation.hidden).toBe(false);
      expect(elements.exchangeForm.hidden).toBe(false);
      expect(elements.savingsView.hidden).toBe(true);
      expect(elements.exchangeViewButton.attributes.get("aria-pressed")).toBe("true");
      expect(elements.savingsViewButton.attributes.get("aria-pressed")).toBe("false");
      expect(elements.exchangeForm.attributes.get("data-existing-state")).toBe("sell-amount");
    }
  });

  test("reports missing required markup explicitly", () => {
    const service = {
      deposit: async () => ({ hash: "0x1" as const }),
      withdraw: async () => ({ hash: "0x1" as const }),
      hasPendingDeposit: () => false,
      hasSubmittedTransaction: () => false,
      cancelPendingDeposit: () => {},
      getLatestPosition: () => "",
    };
    expect(() => new SavingsAccountComponent(service, { getElementById: () => null })).toThrow("missing #exchangeViewButton");
  });
});

describe("savings deposit controls", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("passes exact base units to the deposit service and shows a confirmed transaction", async () => {
    let received = 0n;
    const elements = createNavigation({
      deposit: async (amount: bigint) => {
        received = amount;
        return { hash: "0x1234", tokenId: 42n };
      },
    });
    elements.savingsAmount.value = "12.000000000000000001";
    elements.savingsDepositButton.click();
    await settle();
    expect(received).toBe(12000000000000000001n);
    expect(elements.savingsStatus.textContent).toContain("Deposit confirmed — position #42");
    expect(elements.savingsTransaction.href).toBe("https://etherscan.io/tx/0x1234");
    expect(elements.savingsAmount.value).toBe("");
    expect(elements.savingsDepositButton.disabled).toBe(false);
  });

  test("rejects invalid amounts without requesting any wallet action", async () => {
    let calls = 0;
    const elements = createNavigation({
      deposit: async () => {
        calls++;
      },
    });
    for (const value of ["", "0", "-1", "1e3", "1.0000000000000000001"]) {
      elements.savingsAmount.value = value;
      elements.savingsDepositButton.click();
      await settle();
    }
    expect(calls).toBe(0);
    expect(elements.savingsStatus.textContent).toContain("18 decimal places");
  });

  test("prevents duplicate submissions and restores controls after rejection", async () => {
    let calls = 0;
    let reject: (error: Error) => void = () => {};
    const elements = createNavigation({
      deposit: () => {
        calls++;
        return new Promise((_, rejectPromise) => {
          reject = rejectPromise;
        });
      },
    });
    elements.savingsAmount.value = "10";
    elements.savingsDepositButton.click();
    elements.savingsDepositButton.click();
    expect(calls).toBe(1);
    expect(elements.savingsDepositButton.disabled).toBe(true);
    expect(elements.savingsWithdrawButton.disabled).toBe(true);
    reject(new Error("User rejected the request"));
    await settle();
    expect(elements.savingsStatus.textContent).toContain("User rejected");
    expect(elements.savingsDepositButton.disabled).toBe(false);
    expect(elements.savingsTransaction.hidden).toBe(true);
  });

  test("resumes a partial deposit without requiring another LUSD amount", async () => {
    let received = -1n;
    const elements = createNavigation({
      hasPendingDeposit: () => true,
      deposit: async (amount: bigint) => {
        received = amount;
        throw new Error("Mint failed");
      },
    });
    expect(elements.savingsDepositButton.textContent).toBe("Resume deposit");
    expect(elements.savingsAmount.disabled).toBe(true);
    elements.savingsDepositButton.click();
    await settle();
    expect(received).toBe(0n);
    expect(elements.savingsStatus.textContent).toContain("without swapping again");
    expect(elements.savingsCancelButton.hidden).toBe(false);
  });

  test("does not allow dismissing an unconfirmed transaction", () => {
    const elements = createNavigation({ hasPendingDeposit: () => true, hasSubmittedTransaction: () => true });
    expect(elements.savingsCancelButton.disabled).toBe(true);
  });

  test("withdraws by position ID and explicitly reports both underlying assets", async () => {
    let received = 0n;
    const elements = createNavigation({
      withdraw: async (id: bigint) => {
        received = id;
        return { hash: "0x5678" };
      },
    });
    elements.savingsPositionId.value = "42";
    elements.savingsWithdrawButton.click();
    await settle();
    expect(received).toBe(42n);
    expect(elements.savingsStatus.textContent).toContain("LUSD, UUSD and accrued fees");
  });
});

describe("savings markup safeguards", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const panel = html.match(/<section id="savingsView"[\s\S]*?<\/section>/)?.[0] ?? "";
  const css = readFileSync(new URL("../public/styles/main.css", import.meta.url), "utf8");

  test("exposes account navigation independently of the hidden legacy tabs", () => {
    expect(html).toContain('<nav class="account-navigation"');
    expect(html).not.toContain('class="tabs account-navigation"');
    expect(css).toMatch(/\.account-navigation\s*\{[^}]*display:\s*flex/);
  });

  test("exposes a working deposit control with transaction and recovery feedback", () => {
    expect(panel).toContain('id="savingsAmount"');
    expect(panel).toMatch(/<button[^>]*id="savingsDepositButton"[^>]*>Deposit LUSD<\/button>/);
    expect(panel.match(/<button[^>]*id="savingsDepositButton"[^>]*>/)?.[0]).not.toContain("disabled");
    expect(panel).toContain('id="savingsStatus"');
    expect(panel).toContain("separate wallet confirmations");
    expect(panel).toContain("resume the deposit without swapping again");
  });

  test("keeps hidden exchange elements hidden when live refreshes set inline display styles", () => {
    expect(css).toMatch(/\.direction-toggle\[hidden\],\s*\.exchange-form\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
  });

  test("shows the narrow range and risks without promising a live yield", () => {
    expect(panel).toContain("Uniswap v4 concentrated liquidity");
    expect(panel).toContain("0.9999–1.0001 LUSD per UUSD");
    expect(panel).toContain("Not available — variable fees");
    expect(panel).toContain("not an insured bank account");
    expect(panel).toContain("earn no swap fees while out of range");
    expect(panel).toContain("can cause losses");
  });
});
