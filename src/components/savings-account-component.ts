import type { SavingsResult, SavingsService } from "../services/savings-service.ts";
import { parseSavingsAmount } from "../utils/savings-utils.ts";

interface SavingsActions {
  deposit: SavingsService["deposit"];
  withdraw: SavingsService["withdraw"];
  hasPendingDeposit: SavingsService["hasPendingDeposit"];
  hasSubmittedTransaction: SavingsService["hasSubmittedTransaction"];
  cancelPendingDeposit: SavingsService["cancelPendingDeposit"];
  getLatestPosition: SavingsService["getLatestPosition"];
}

/** Keeps savings transactions and navigation separate from the exchange form. */
export class SavingsAccountComponent {
  private _isBusy = false;
  private _amount: HTMLInputElement;
  private _position: HTMLInputElement;
  private _deposit: HTMLButtonElement;
  private _withdraw: HTMLButtonElement;
  private _cancel: HTMLButtonElement;
  private _status: HTMLElement;
  private _transaction: HTMLAnchorElement;

  constructor(private _service: SavingsActions, root: Pick<Document, "getElementById"> = document) {
    const exchangeButton = getRequiredElement(root, "exchangeViewButton");
    const savingsButton = getRequiredElement(root, "savingsViewButton");
    const exchangeNavigation = getRequiredElement(root, "exchangeNavigation");
    const exchangeForm = getRequiredElement(root, "exchangeForm");
    const savingsView = getRequiredElement(root, "savingsView");

    function selectView(isSavingsSelected: boolean): void {
      // The exchange may refresh asynchronously; hidden remains authoritative.
      exchangeNavigation.hidden = isSavingsSelected;
      exchangeForm.hidden = isSavingsSelected;
      savingsView.hidden = !isSavingsSelected;
      exchangeButton.classList.toggle("active", !isSavingsSelected);
      savingsButton.classList.toggle("active", isSavingsSelected);
      exchangeButton.setAttribute("aria-pressed", String(!isSavingsSelected));
      savingsButton.setAttribute("aria-pressed", String(isSavingsSelected));
    }

    exchangeButton.addEventListener("click", () => selectView(false));
    savingsButton.addEventListener("click", () => selectView(true));
    selectView(false);

    this._amount = getRequiredElement(root, "savingsAmount") as HTMLInputElement;
    this._position = getRequiredElement(root, "savingsPositionId") as HTMLInputElement;
    this._deposit = getRequiredElement(root, "savingsDepositButton") as HTMLButtonElement;
    this._withdraw = getRequiredElement(root, "savingsWithdrawButton") as HTMLButtonElement;
    this._cancel = getRequiredElement(root, "savingsCancelButton") as HTMLButtonElement;
    this._status = getRequiredElement(root, "savingsStatus");
    this._transaction = getRequiredElement(root, "savingsTransaction") as HTMLAnchorElement;
    this._deposit.addEventListener("click", () => {
      void this._execute(false);
    });
    this._withdraw.addEventListener("click", () => {
      void this._execute(true);
    });
    this._cancel.addEventListener("click", () => {
      try {
        this._service.cancelPendingDeposit();
      } catch (error) {
        this._status.textContent = error instanceof Error ? error.message : "Could not cancel pending deposit.";
        return;
      }
      this._status.textContent = "Deposit cancelled. Remaining LUSD and UUSD stay in your wallet.";
      this._render();
    });
    this.refresh();
  }

  refresh(): void {
    if (this._isBusy) return;
    this._position.value = this._service.getLatestPosition();
    this._transaction.hidden = true;
    this._status.textContent = this._service.hasPendingDeposit() ? "A pending deposit is available to resume." : "";
    this._render();
  }

  private async _execute(isWithdrawal: boolean): Promise<void> {
    if (this._isBusy) return;
    this._isBusy = true;
    this._transaction.hidden = true;
    this._status.textContent = "Checking savings transaction…";
    this._render();
    try {
      let result: SavingsResult;
      const progress = (message: string) => {
        this._status.textContent = message;
      };
      if (isWithdrawal) {
        if (!/^\d+$/.test(this._position.value) || BigInt(this._position.value) <= 0n) throw new Error("Enter the savings position ID to withdraw.");
        result = await this._service.withdraw(BigInt(this._position.value), progress);
      } else {
        const amount = this._service.hasPendingDeposit() ? 0n : parseSavingsAmount(this._amount.value);
        result = await this._service.deposit(amount, progress);
      }
      this._status.textContent = isWithdrawal
        ? "Withdrawal confirmed. LUSD, UUSD and accrued fees have been returned to your wallet."
        : `Deposit confirmed${result.tokenId === undefined ? "" : ` — position #${result.tokenId}`}. Unused tokens remain in your wallet.`;
      if (!isWithdrawal) this._amount.value = "";
      this._position.value = this._service.getLatestPosition();
      this._transaction.href = `https://etherscan.io/tx/${result.hash}`;
      this._transaction.hidden = false;
    } catch (error) {
      let recovery = "";
      if (this._service.hasSubmittedTransaction()) {
        recovery = " Resume to check the submitted transaction; it will not be sent again.";
      } else if (this._service.hasPendingDeposit()) {
        recovery = " Resume the pending deposit without swapping again, or keep the remaining tokens in your wallet.";
      }
      this._status.textContent = `${error instanceof Error ? error.message : "Savings transaction failed."}${recovery}`;
    } finally {
      this._isBusy = false;
      this._render();
    }
  }

  private _render(): void {
    const hasPending = this._service.hasPendingDeposit();
    this._amount.disabled = this._isBusy || hasPending;
    this._position.disabled = this._isBusy;
    this._deposit.disabled = this._isBusy;
    this._withdraw.disabled = this._isBusy || hasPending;
    this._cancel.disabled = this._isBusy || this._service.hasSubmittedTransaction();
    this._cancel.hidden = !hasPending;
    this._deposit.textContent = this._isBusy ? "Transaction in progress…" : hasPending ? "Resume deposit" : "Deposit LUSD";
  }
}

function getRequiredElement(root: Pick<Document, "getElementById">, id: string): HTMLElement {
  const element = root.getElementById(id);
  if (!element) throw new Error(`Savings account is missing #${id}`);
  return element;
}
