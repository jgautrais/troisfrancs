<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { reconcileTarget, targetAccounts, transferErrorKey, transferUndo, validateTransferForm, type TransferField } from "../lib/transfer-form";
  import { markOfRow } from "../lib/category-mark";
  import { operationText, compatibleAccounts, validateOperationForm, type OperationField } from "../lib/operation-form";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { newRepeatFields, validateRepeat } from "../lib/recurrence-form";
  import type { Scope } from "../lib/recurrence-scope";
  import { DialogFields, type FieldsSnapshot } from "../lib/dialog-fields.svelte";
  import { dialogStart } from "../lib/dialog-start";
  import { StaleChoices } from "../lib/stale-choices";
  import { markOf, reconcileFiling } from "../lib/category-picker";
  import { OccurrenceScope } from "../lib/occurrence-scope.svelte";
  import { failureOf } from "../lib/dialog-errors";
  import { operationRuleContent, ruleEditorValues, transferRuleContent } from "../lib/rule-editor";
  import { removeTransferScopedWrite, removeTransferWrite, writeOperation, writeRule, writeTransfer } from "../lib/dialog-write";
  import AmountInput from "./AmountInput.svelte";
  import PayeeField from "./PayeeField.svelte";
  import CategoryField from "./CategoryField.svelte";
  import PayeeOffer from "./PayeeOffer.svelte";
  import AccountField from "./AccountField.svelte";
  import DescriptionField from "./DescriptionField.svelte";
  import DateField from "./DateField.svelte";
  import PointedEstimated from "./PointedEstimated.svelte";
  import OperationScopeStep from "./OperationScopeStep.svelte";
  import ModeSwitch from "./ModeSwitch.svelte";
  import TransferFields from "./TransferFields.svelte";
  import RuleScopeNote from "./RuleScopeNote.svelte";
  import OccurrenceRule from "./OccurrenceRule.svelte";
  import DialogFooter from "./DialogFooter.svelte";
  import RepeatBlock from "./RepeatBlock.svelte";
  import type { OperationDialogProps } from "./operation-dialog-props";
  import { fieldIds, repeatIds } from "./operation-dialog-ids";
  import { answerStillHolds, offerState, pendingChange, type Answer, type PendingChange } from "../lib/payee-offer";
  import { changePayeeDefault } from "../lib/payees-api";
  import { dialogText, offerAnnouncement, offerFailedText, updatedText } from "./dialog-texts";

  let { workspaceId, accounts, operation, transfer, transferSourceId = "", accountId, today, categories = $bindable(null), recent = [], payees = $bindable(null), recentPayees = [], onsaved, ondelete, startStep, editRule, startRepeat = false, onrulesaved, ontransfersaved, ontransferdeleted, onclose }: OperationDialogProps = $props();

  const text = (key: string) => dialogText(today, key);

  let dialog: HTMLDialogElement;
  let form: HTMLFormElement;

  // The dialog is remounted for each operation (`{#key}` in the page): the initial values are read once.
  const initial = untrack(() => operation);
  const initialTransfer = untrack(() => transfer);
  /** An existing item keeps its kind: the switch is offered on creation only. */
  const editing = initial !== undefined || initialTransfer !== undefined || untrack(() => editRule) !== undefined;
  let mode = $state<"operation" | "transfer">(initialTransfer ? "transfer" : "operation");
  const asTransfer = $derived(mode === "transfer");
  const initialMark = initial ? markOfRow({ categoryName: null, categorySwatch: null, subcategoryName: null, ...initial }) : null;
  const begin = untrack(() => dialogStart({ operation, transfer, today, accountId, transferSourceId }));
  const f = new DialogFields(begin.operation, begin.transfer);
  /** The item being edited is estimated: pointing it confirms the amount, so the dialog asks to check it. */
  const storedEstimated = initial?.estimated === true || initialTransfer?.estimated === true;
  let errors = $state<{ field: OperationField | TransferField; key: string }[]>([]);
  let formError = $state<string | null>(null);
  let busy = $state(false);
  /** An occurrence of a recurrence cannot be repeated again: the switch gives way to a note (the rule is edited elsewhere). */
  const occurrenceOf = initial ?? initialTransfer;
  const occurrence = occurrenceOf?.scheduleId ? { exception: occurrenceOf.exception === true } : null;
  /** An operation of the occurrence (a side of a transfer): what the scope calls read. */
  const occurrenceId = initial?.id ?? initialTransfer?.operationId ?? null;
  /** The rule of the occurrence and the scope step (DESIGN.md, "Editing an occurrence and its rule"). */
  const scope = new OccurrenceScope();
  const stale = new StaleChoices(untrack(() => workspaceId), f, (tree) => (categories = tree), (list) => (payees = list));
  /** The rule editor: the same dialog turned to the Schedule of the occurrence. */
  let ruleMode = $state(false);
  /** The step of the dialog: the form, or the scope of an edit or a deletion of an occurrence. */
  let view = $state<"form" | "scope">("form");
  let repeatOn = $state(untrack(() => startRepeat));
  /** Opened on a rule from the page: the Schedule is being read. */
  let ruleLoading = $state(untrack(() => editRule) !== undefined);
  let repeatFields = $state(newRepeatFields());
  let repeatSubmitted = $state(false);
  const repeating = $derived((repeatOn && !occurrence) || ruleMode);
  const repeatErrors = $derived(repeating ? validateRepeat(repeatFields, f.date) : []);

  /** The tree the dialog asked for did not come: the selector shows no category, the notice alone says it. */
  let treeFailed = $state(false);
  // A category filled while the tree was loading is checked once it is there.
  $effect(() => {
    if (!categories || !f.filingAuto) return;
    const next = reconcileFiling(f.filing, categories);
    if (next === f.filing) return;
    f.filing = next;
    if (!next.categoryId) f.filingAuto = false;
  });
  /** What the payee did to the category, in words (the name comes with the tree). */
  const categoryNotice = $derived.by(() => {
    if (f.filled === "emptied") return m.operation_category_emptied();
    if (f.filled === "filled" && !categories) return treeFailed && f.filing.categoryId ? m.operation_category_filled_unnamed() : "";
    const found = f.filled === "filled" && categories ? markOf(categories, f.filing) : null;
    if (!found) return "";
    return m.operation_category_filled({ name: found.subcategory ? `${found.category.name} › ${found.subcategory.name}` : found.category.name });
  });

  /** The answer to the offer of a default category, written with the item (`payee-offer.ts`). */
  let answer = $state<Answer | null>(null);
  const offerShown = $derived(offerState({ creating: !editing && !asTransfer, payeeId: f.payeeId, filing: f.filing, payees, tree: categories }, answer));
  $effect(() => {
    if (answer && !answerStillHolds(answer, f.payeeId, f.filing)) answer = null;
  });

  const offered = untrack(() => compatibleAccounts(accounts, initial ? initial.accountId : null));
  const currency = $derived(accounts.find((a) => a.id === (asTransfer ? f.source : f.account))?.currency ?? offered[0]?.currency ?? "EUR");
  const errorOf = (field: OperationField | TransferField) => errors.find((e) => e.field === field);
  /** The accounts a transfer can go to, for the source chosen; none left when the source is alone in its currency. */
  const targets = $derived(targetAccounts(accounts, f.source));
  const noTarget = $derived(asTransfer && f.source !== "" && targets.length === 0);
  // Changing the source recomputes the targets; a target that is no longer valid (other currency, or the source) is cleared.
  $effect(() => {
    const next = reconcileTarget(accounts, f.source, f.target);
    if (next !== f.target) f.target = next;
  });
  onMount(() => {
    dialog.showModal();
    document.getElementById(fieldIds.amount)?.focus();
    if (!categories) void stale.loadCategories().then((tree) => (treeFailed = !tree));
    if (occurrence) void scope.load(workspaceId, occurrenceId, occurrenceOf?.scheduleId ?? null, today).then(() => {
      if (startStep === "delete" && scope.counts) void openScope("delete");
    });
    if (editRule !== undefined) void openRule(editRule);
  });

  /** The rule editor straight from the Recurrences page: reads the Schedule and what it holds, then turns the form into the editor. */
  async function openRule(id: string) {
    await scope.loadRule(workspaceId, id, today);
    ruleLoading = false;
    if (!scope.schedule || !scope.scheduleCounts) formError = "error_generic";
    else if (!scope.upcoming) formError = "recur_rule_ended";
    else startRuleEditor();
  }

  /** Shows the scope step. */
  async function openScope(kind: "edit" | "delete") {
    if (!scope.counts) {
      busy = true;
      await scope.load(workspaceId, occurrenceId, occurrenceOf?.scheduleId ?? null, today);
      busy = false;
      if (!scope.counts) {
        formError = "error_generic";
        return;
      }
    }
    scope.start(kind);
    formError = null;
    view = "scope";
    await tick();
    (dialog.querySelector('input[name="recur-scope"]:checked') as HTMLElement | null)?.focus();
  }

  function backToForm() {
    view = "form";
    formError = null;
  }

  /** The fields of the occurrence, kept while the rule editor shows those of the Schedule. */
  let occurrenceFields: { fields: FieldsSnapshot; repeat: typeof repeatFields } | null = null;

  function startRuleEditor() {
    const { schedule, upcoming } = scope;
    if (!schedule || !upcoming) return;
    // The Recurrences page opens the editor of a Schedule of transfers without an occurrence: the dialog turns to transfer mode.
    if (schedule.targetAccountId) mode = "transfer";
    occurrenceFields = { fields: f.snapshot(), repeat: repeatFields };
    const values = ruleEditorValues(schedule, upcoming.from);
    f.loadRule(values, asTransfer);
    repeatFields = values.repeat;
    errors = [];
    formError = null;
    repeatSubmitted = false;
    ruleMode = true;
    void tick().then(() => document.getElementById(fieldIds.amount)?.focus());
  }

  function leaveRuleEditor() {
    if (!occurrenceFields) return;
    f.restore(occurrenceFields.fields);
    repeatFields = occurrenceFields.repeat;
    f.cleared = initial?.cleared ?? false;
    errors = [];
    formError = null;
    ruleMode = false;
    void tick().then(() => document.getElementById(fieldIds.amount)?.focus());
  }

  async function focusFirstError() {
    await tick();
    const first = errors[0];
    if (first) document.getElementById(fieldIds[first.field])?.focus();
  }

  /** The switch: the amount is signed for a transaction and above zero for a transfer; errors of the other mode go. */
  function choose(next: "operation" | "transfer") {
    if (next === mode) return;
    mode = next;
    errors = [];
    formError = null;
    if (f.amount !== null) f.amount = Math.abs(f.amount);
  }

  /** Shows the errors of a failed write: back on the form when a field is to blame. */
  async function showError(code: string) {
    const failure = failureOf(code, asTransfer);
    await stale.drop(failure.drops, code);
    if (failure.backToForm) view = "form";
    if (failure.repeatField) repeatSubmitted = true;
    if (failure.error) errors = [failure.error];
    if (failure.formError) formError = failure.formError;
    if (failure.focus === "error") return focusFirstError();
    if (failure.focus === "repeat") {
      await tick();
      document.getElementById(repeatIds[failure.repeatField!])?.focus();
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    formError = null;
    if (view === "scope") return confirmScope();
    errors = asTransfer ? validateTransferForm(f.transfer(), accounts) : validateOperationForm(f.operation());
    repeatSubmitted = true;
    if (errors.length) return focusFirstError();
    if (repeatErrors.length) {
      await tick();
      return document.getElementById(repeatIds[repeatErrors[0].field])?.focus();
    }
    if (ruleMode) return saveRule();
    // An occurrence is saved through its scope: the choice comes first.
    if (occurrence && view === "form") return openScope("edit");
    return submit(occurrence ? scope.chosen : null);
  }

  /** The scope step's confirmation: the save of the form, or the deletion, with the scope chosen. */
  async function confirmScope() {
    if (scope.kind === "edit") return submit(scope.chosen);
    if (asTransfer) return removeTransferScoped();
    if (!initial) return;
    ondelete?.(initial, { scope: scope.chosen, today });
    dialog.close();
  }

  /** The toast of a write on an occurrence: a new exception, or how many occurrences the scope reached. */
  function scopedMessage(chosen: Scope | null, exception: boolean | undefined) {
    if (chosen === "occurrence" && exception && !occurrence?.exception) return m.recur_toast_exception();
    if (chosen === "following" || chosen === "upcoming") return updatedText(scope.chosenCount);
    return undefined;
  }

  /** Writes the form: `chosen` is set for an occurrence (the dialog has gone through the scope step). */
  async function submit(chosen: Scope | null) {
    busy = true;
    // As the form stands now: the answer is written once the item is saved.
    const pending = pendingChange(offerShown);
    const common = { workspaceId, today, scope: chosen, repeating, repeatFields };
    const out = asTransfer
      ? await writeTransfer({ ...common, initial: initialTransfer, operationId: occurrenceId, fields: f.transfer() })
      : await writeOperation({ ...common, initial, fields: f.operation() });
    if (!out || "code" in out) {
      busy = false;
      return out ? showError(out.code) : dialog.close();
    }
    if ("transfer" in out) ontransfersaved?.(out.transfer, !initialTransfer, out.occurrenceCount, scopedMessage(chosen, out.transfer.exception));
    else {
      // Before the caller is told: what it reads again, and the next item added, know the answer.
      const failed = pending && !(await writeAnswer(pending));
      onsaved(out.operation, !initial, out.occurrenceCount, failed ? offerFailedText(pending, out.occurrenceCount !== undefined) : scopedMessage(chosen, out.operation.exception));
    }
    busy = false;
    // Already gone when the person closed it during the writes.
    dialog?.close();
  }

  /** Writes the answer to the offer and keeps the payees of the caller up to date; false when it was not saved. */
  async function writeAnswer({ payeeId, change }: PendingChange) {
    const out = await changePayeeDefault(workspaceId, payeeId, change);
    if ("code" in out) return false;
    payees = payees?.map((p) => (p.id === payeeId ? out.value : p)) ?? null;
    return true;
  }

  /** The rule editor's save: the content, the rule and the default of the upcoming occurrences, in one write on the Schedule. */
  async function saveRule() {
    const { schedule, upcoming } = scope;
    if (!schedule || !upcoming) return;
    busy = true;
    const content = asTransfer ? transferRuleContent({ source: f.source, target: f.target, amount: f.amount as number, description: f.description }) : operationRuleContent(f.operation(), schedule);
    const out = await writeRule({ workspaceId, today, schedule, content, repeatFields, estimated: f.estimated, date: f.date, upcomingFrom: upcoming.from });
    busy = false;
    if ("code" in out) return showError(out.code);
    const message = updatedText(upcoming.count, out.detached);
    if (initialTransfer) ontransfersaved?.({ ...initialTransfer, sourceOperationId: occurrenceId ?? "", targetOperationId: "" }, false, undefined, message, true);
    else if (initial) onsaved(initial, false, undefined, message, true);
    else onrulesaved?.(message);
    dialog.close();
  }

  /** The deletion of an occurrence of a recurring transfer, with the scope chosen: one occurrence offers the undo, several say how many went. */
  async function removeTransferScoped() {
    if (!initialTransfer || busy) return;
    busy = true;
    const out = await removeTransferScopedWrite(workspaceId, initialTransfer.id, scope.chosen, today);
    busy = false;
    if ("code" in out) return showError(out.code);
    ontransferdeleted?.({ count: out.deleted, undo: scope.chosen === "occurrence" ? transferUndo(initialTransfer) : undefined });
    dialog.close();
  }

  /** Ticking "Pointée" on an estimated item sends the person to the amount: saving confirms it as it stands. */
  function pointedChanged(next: boolean) {
    f.cleared = next;
    if (next && storedEstimated) document.getElementById(fieldIds.amount)?.focus();
  }

  async function remove() {
    if (initialTransfer && busy) return;
    if (occurrence && (initial || initialTransfer)) return void openScope("delete");
    if (initialTransfer) {
      busy = true;
      const code = await removeTransferWrite(workspaceId, initialTransfer.id);
      busy = false;
      if (code) formError = transferErrorKey(code).key;
      else {
        ontransferdeleted?.();
        dialog.close();
      }
    } else if (initial) {
      ondelete?.(initial);
      dialog.close();
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  }

  /** A click on the backdrop lands on the dialog element itself, not on its content. */
  function onbackdrop(event: MouseEvent) {
    if (event.target === dialog) dialog.close();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="sheet" aria-labelledby="operation-dialog-title" {onclose} {onkeydown} onclick={onbackdrop}>
  <form bind:this={form} class="sheet-form" onsubmit={save} novalidate>
    <header class="sheet-head">
      <h2 id="operation-dialog-title" class="m-0 text-xl">{view === "scope" ? (scope.kind === "delete" ? m.recur_scope_title_delete() : m.recur_scope_title_edit()) : ruleMode ? m.recur_rule_title() : asTransfer ? (initialTransfer ? m.transfer_dialog_edit_title() : m.transfer_dialog_new_title()) : initial ? m.operation_dialog_edit_title() : m.operation_dialog_new_title()}</h2>
      <button type="button" class="sheet-close" aria-label={m.operation_close()} onclick={() => dialog.close()}>×</button>
    </header>

    {#if view === "scope" && (initial || initialTransfer)}
      <OperationScopeStep label={initial ? operationText(initial) : initialTransfer?.description?.trim() || m.xfer_row_label()} {scope} {formError} {text} />
    {/if}

    {#if ruleLoading}<p class="sheet-body m-0 text-ink-muted" role="status">{m.recur_page_loading()}</p>{/if}
    <div class="sheet-body" style:display={view === "scope" || ruleLoading ? "none" : undefined}>
      {#if f.cleared && storedEstimated && !ruleMode}
        <p class="sheet-wide note-banner" role="note" data-testid="estimated-point-note">{m.estimated_dialog_point_note()}</p>
      {/if}
      {#if !editing}
        <ModeSwitch {asTransfer} onchoose={choose} />
      {/if}

      <div class="sheet-wide">
        {#key `${mode}${ruleMode}`}
          <AmountInput id={fieldIds.amount} label={m.operation_field_amount()} bind:value={f.amount} {currency} negative={!initial && !asTransfer} unsigned={asTransfer} showEmpty={errorOf("amount") !== undefined && f.amount === null} />
        {/key}
        {#if errorOf("amount") && f.amount !== null}<p class="mt-2 text-sm text-danger" role="alert">{text(errorOf("amount")!.key)}</p>{/if}
      </div>

      {#if !asTransfer}
        <PayeeField {workspaceId} bind:payees bind:payeeId={f.payeeId} initialName={initial?.payeeName ?? null} recentIds={recentPayees} error={errorOf("payee")} {text} onpick={(payee) => f.payeeChosen(payee, categories)} />
      {/if}

      <DescriptionField bind:description={f.description} error={errorOf("description")} {text} />

      {#if !asTransfer}
        <CategoryField {workspaceId} bind:categories bind:filing={f.filing} {recent} {initialMark} error={errorOf("category")} {text} notice={categoryNotice || offerAnnouncement(offerShown)} onchoose={() => f.filingChosen()}>
          {#snippet below()}<PayeeOffer current={offerShown} disabled={busy} onanswer={(next) => (answer = next)} />{/snippet}
        </CategoryField>
      {:else}
      <TransferFields {accounts} {targets} bind:source={f.source} bind:target={f.target} {noTarget} {errorOf} {text} />
      {/if}

      <DateField bind:date={f.date} label={ruleMode ? m.recur_next_date_label() : repeating ? m.recur_first_date_label() : m.operation_field_date()} wide={asTransfer} error={errorOf("date")} {text} />

      {#if !asTransfer}
        <AccountField accounts={offered} bind:account={f.account} editing={initial !== undefined} error={errorOf("account")} {text} />
      {/if}

      {#if ruleMode}
          <RuleScopeNote upcoming={scope.upcoming} settled={scope.counts?.settled === true} locale={currentLocale.value} />
          <RepeatBlock bind:on={repeatOn} bind:fields={repeatFields} start={f.date} {today} existing={false} errors={repeatErrors} submitted={repeatSubmitted} fixed />
        {:else if occurrence}
          <OccurrenceRule {asTransfer} {scope} exception={occurrence.exception} {workspaceId} onedit={startRuleEditor} />
        {:else}
          <RepeatBlock bind:on={repeatOn} bind:fields={repeatFields} start={f.date} {today} existing={editing} errors={repeatErrors} submitted={repeatSubmitted} transfer={asTransfer} />
        {/if}

      <PointedEstimated cleared={f.cleared} bind:estimated={f.estimated} showPointed={!ruleMode} {repeating} onpointed={pointedChanged} />

      {#if formError}<p class="sheet-wide alert alert-danger" role="alert">{text(formError)}</p>{/if}
    </div>

    <DialogFooter {view} {scope} {busy} {editing} {ruleMode} hasOccurrence={initial !== undefined} submitDisabled={noTarget || ruleLoading || (editRule !== undefined && !ruleMode)} onback={backToForm} onremove={remove} onleave={leaveRuleEditor} onclose={() => dialog.close()} />
  </form>
</dialog>
