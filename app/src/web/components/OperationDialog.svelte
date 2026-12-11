<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import type { Account } from "../lib/accounts";
  import { createOperation, fetchOccurrenceScopes, fetchSchedule, fetchScheduleScopes, repeatOperation, updateOperation, updateSchedule, type ScheduleValues } from "../lib/operations-api";
  import { createTransfer, deleteTransferOccurrence, deleteTransfer, repeatTransfer, updateTransfer, type StoredTransfer } from "../lib/transfers-api";
  import type { TransferDeletion } from "../lib/operation-flow";
  import {
    newTransferFields,
    reconcileTarget,
    targetAccounts,
    transferChanges,
    transferErrorKey,
    transferFields,
    transferPayload,
    validateTransferForm,
    type TransferField,
    type TransferValues,
  } from "../lib/transfer-form";
  import { fetchPayees, type Payee } from "../lib/payees-api";
  import { fetchCategories } from "../lib/categories-api";
  import { NOT_FILED, type CategoryNode, type Filing } from "../lib/category-manage";
  import { markOfRow, type CategoryLabel } from "../lib/category-mark";
  import { reconcileFiling } from "../lib/category-picker";
  import {
    DESCRIPTION_MAX,
    operationText,
    compatibleAccounts,
    newOperationFields,
    operationErrorKey,
    operationFields,
    operationPayload,
    validateOperationForm,
    type FieldError,
    type OperationField,
    type OperationValues,
  } from "../lib/operation-form";
  import { horizonOf, INTERVAL_MAX } from "../../shared/recurrence";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { formatDayShort } from "../lib/day-format";
  import { newRepeatFields, repeatBody, repeatErrorKey, createdSlots, ruleSentence, validateRepeat, type RepeatField } from "../lib/recurrence-form";
  import { ruleFieldsOfSchedule, ruleSentenceStart, scheduleBody, scopeBody, scopeErrorKey, scopeOptions, type ScheduleCounts, type Scope, type ScopeCounts } from "../lib/recurrence-scope";
  import { ruleTexts } from "./rule-texts";
  import { categoriesPath, payeesPath, recurrencesPath } from "../lib/routes";
  import { datePicker } from "../actions/date-picker";
  import AmountInput from "./AmountInput.svelte";
  import PointingBox from "./PointingBox.svelte";
  import CategoryPicker from "./CategoryPicker.svelte";
  import PayeePicker from "./PayeePicker.svelte";
  import AccountPicker from "./AccountPicker.svelte";
  import RepeatBlock from "./RepeatBlock.svelte";

  /**
   * Creates (`operation` absent) or edits an operation, in a modal dialog that is a sheet fixed to the bottom of
   * the screen (DESIGN.md, "Operation dialog"). `onsaved` gets the stored operation, `ondelete` is called for the
   * Delete button (the page deletes and offers the undo), `onclose` when the dialog goes away.
   *
   * The same dialog edits a transfer: a new one through the "Transfer" choice of the switch (offered on creation
   * only), an existing one when `transfer` is given (the entry point of the lists: `transferFromRow`). A transfer is
   * saved and deleted by the dialog itself (`ontransfersaved`, `ontransferdeleted`).
   */
  let { workspaceId, accounts, operation, transfer, transferSourceId = "", accountId, today, categories = $bindable(null), recent = [], payees = $bindable(null), recentPayees = [], onsaved, ondelete, startStep, editRule, startRepeat = false, onrulesaved, ontransfersaved, ontransferdeleted, onclose }: {
    workspaceId: string;
    accounts: Account[];
    operation?: OperationValues & Partial<CategoryLabel>;
    /** A transfer to edit: the dialog opens in transfer mode with its values. */
    transfer?: TransferValues;
    /** Source account preselected for a new transfer: the account of the page, none elsewhere. */
    transferSourceId?: string;
    /** Account preselected for a new operation. */
    accountId: string;
    today: string;
    /** The category tree of the workspace (the page owns it, the selector adds what it creates); null until loaded. */
    categories?: CategoryNode[] | null;
    /** The category pairs of the newest operations, for the "Recent" group of the selector. */
    recent?: Filing[];
    /** The payees of the workspace (the page owns them, the selector adds what it creates); null until loaded. */
    payees?: Payee[] | null;
    /** The ids of the payees of the newest operations, for the "Recent" group of the selector. */
    recentPayees?: string[];
    /** `message` replaces the toast of the page (a scoped edit, a changed rule); `ruleChanged`: it is the rule that changed (the toast offers the list of recurrences). */
    onsaved: (operation: OperationValues, created: boolean, occurrenceCount?: number, message?: string, ruleChanged?: boolean) => void;
    /** `scoped` is given for an occurrence: how far the deletion goes, and the browser's today. */
    ondelete?: (operation: OperationValues, scoped?: { scope: Scope; today: string }) => void;
    /** Opens an occurrence straight on the scope step of its deletion (the Delete key of a list row). */
    startStep?: "delete";
    /** The Recurrences page edits a rule without an occurrence: the id of its Schedule, and the dialog opens as the rule editor. */
    editRule?: string;
    /** A new item that repeats: the "Repeat" block is on when the dialog opens (the "Add a recurrence" button). */
    startRepeat?: boolean;
    /** The rule editor opened with `editRule` was saved: the toast text. */
    onrulesaved?: (message: string) => void;
    ontransfersaved?: (transfer: StoredTransfer, created: boolean, occurrenceCount?: number, message?: string, ruleChanged?: boolean) => void;
    ontransferdeleted?: (deletion?: TransferDeletion) => void;
    onclose: () => void;
  } = $props();

  const text = (key: string) =>
    (m as unknown as Record<string, (input?: Record<string, unknown>) => string>)[key]({ horizon: formatDayShort(horizonOf(today), currentLocale.value), max: INTERVAL_MAX });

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
  const start = untrack(() => {
    if (initial) return operationFields(initial);
    const fields = newOperationFields(today, accountId);
    if (!initialTransfer) return fields;
    const t = transferFields(initialTransfer);
    return { ...fields, date: t.date, description: t.description, amount: t.amount, negative: false, cleared: t.cleared, estimated: t.estimated };
  });
  const tstart = untrack(() => (initialTransfer ? transferFields(initialTransfer) : newTransferFields(today, transferSourceId)));
  let date = $state(start.date);
  let description = $state(start.description);
  let account = $state(start.accountId);
  let amount = $state<number | null>(start.amount);
  let cleared = $state(start.cleared);
  let estimated = $state(start.estimated);
  /** The item being edited is estimated: pointing it confirms the amount, so the dialog asks to check it. */
  const storedEstimated = initial?.estimated === true || initialTransfer?.estimated === true;
  let filing = $state<Filing>(start.filing);
  let payeeId = $state<string | null>(start.payeeId);
  let source = $state(tstart.sourceId);
  let target = $state(tstart.targetId);
  let errors = $state<{ field: OperationField | TransferField; key: string }[]>([]);
  let formError = $state<string | null>(null);
  let busy = $state(false);
  /** An occurrence of a recurrence cannot be repeated again: the switch gives way to a note (the rule is edited elsewhere). */
  const occurrenceOf = initial ?? initialTransfer;
  const occurrence = occurrenceOf?.scheduleId ? { exception: occurrenceOf.exception === true } : null;
  /** An operation of the occurrence (a side of a transfer): what the scope calls read. */
  const occurrenceId = initial?.id ?? initialTransfer?.operationId ?? null;
  const occurrenceScheduleId = occurrenceOf?.scheduleId ?? null;
  /** The rule editor: the same dialog turned to the Schedule of the occurrence (DESIGN.md, "Editing an occurrence and its rule"). */
  let ruleMode = $state(false);
  /** The step of the dialog: the form, or the scope of an edit or a deletion of an occurrence. */
  let view = $state<"form" | "scope">("form");
  let scopeKind = $state<"edit" | "delete">("edit");
  let chosen = $state<Scope>("occurrence");
  let counts = $state<ScopeCounts | null>(null);
  let schedule = $state<ScheduleValues | null>(null);
  let scheduleCounts = $state<ScheduleCounts | null>(null);
  let repeatOn = $state(untrack(() => startRepeat));
  /** Opened on a rule from the page: the Schedule is being read. */
  let ruleLoading = $state(untrack(() => editRule) !== undefined);
  let repeatFields = $state(newRepeatFields());
  let repeatSubmitted = $state(false);
  const repeating = $derived((repeatOn && !occurrence) || ruleMode);
  const repeatErrors = $derived(repeating ? validateRepeat(repeatFields, date) : []);

  const offered = untrack(() => compatibleAccounts(accounts, initial ? initial.accountId : null));
  const currency = $derived(accounts.find((a) => a.id === (asTransfer ? source : account))?.currency ?? offered[0]?.currency ?? "EUR");
  const errorOf = (field: OperationField | TransferField) => errors.find((e) => e.field === field);
  /** The accounts a transfer can go to, for the source chosen; none left when the source is alone in its currency. */
  const targets = $derived(targetAccounts(accounts, source));
  const noTarget = $derived(asTransfer && source !== "" && targets.length === 0);
  // Changing the source recomputes the targets; a target that is no longer valid (other currency, or the source) is cleared.
  $effect(() => {
    const next = reconcileTarget(accounts, source, target);
    if (next !== target) target = next;
  });
  const fieldIds: Record<OperationField | TransferField, string> = {
    source: "transfer-source",
    target: "transfer-target",
    amount: "operation-amount",
    payee: "operation-payee",
    description: "operation-description",
    category: "operation-category",
    date: "operation-date",
    account: "operation-account",
  };
  const repeatIds: Record<RepeatField, string> = { interval: "recur-interval", endDate: "recur-end-date", count: "recur-count" };

  onMount(() => {
    dialog.showModal();
    document.getElementById(fieldIds.amount)?.focus();
    if (!categories) void loadCategories();
    if (occurrence) void loadScopes().then(() => {
      if (startStep === "delete" && counts) void openScope("delete");
    });
    if (editRule !== undefined) void openRule(editRule);
  });

  /** The rule editor straight from the Recurrences page: reads the Schedule and what it holds, then turns the form into the editor. */
  async function openRule(id: string) {
    const [s, sc] = await Promise.all([fetchSchedule(workspaceId, id).catch(() => null), fetchScheduleScopes(workspaceId, id, today).catch(() => null)]);
    schedule = s;
    scheduleCounts = sc;
    ruleLoading = false;
    if (!s || !sc) formError = "error_generic";
    else if (!sc.upcoming) formError = "recur_rule_ended";
    else startRuleEditor();
  }

  /** What the occurrence belongs to: its rule, and how many occurrences each scope reaches. */
  async function loadScopes() {
    if (!occurrenceScheduleId || !occurrenceId) return;
    const [c, s, sc] = await Promise.all([
      fetchOccurrenceScopes(workspaceId, occurrenceId, today).catch(() => null),
      fetchSchedule(workspaceId, occurrenceScheduleId).catch(() => null),
      fetchScheduleScopes(workspaceId, occurrenceScheduleId, today).catch(() => null),
    ]);
    counts = c;
    schedule = s;
    scheduleCounts = sc;
  }

  const locale = $derived(currentLocale.value);
  const bannerSentence = $derived(schedule ? ruleSentence(ruleFieldsOfSchedule(schedule), ruleSentenceStart(schedule), ruleTexts(locale)) : "");
  const upcomingCount = $derived(scheduleCounts?.schedule.count ?? 0);
  const upcoming = $derived(scheduleCounts?.upcoming ?? null);
  const options = $derived(counts ? scopeOptions(counts) : []);
  const chosenCount = $derived(options.find((o) => o.scope === chosen)?.count ?? 1);
  const scopeText = (key: string, count?: number) => (m as unknown as Record<string, (input?: Record<string, unknown>) => string>)[key]({ count });
  const countText = (n: number) => (n === 1 ? m.recur_scope_count_one() : m.recur_scope_count_many({ count: n }));
  const updatedText = (count: number, detached = 0) =>
    (count === 1 ? m.recur_toast_rule_updated_one() : m.recur_toast_rule_updated_many({ count })) +
    (detached === 0 ? "" : detached === 1 ? m.recur_toast_detached_one() : m.recur_toast_detached_many({ count: detached }));

  /** Shows the scope step; the first card (this occurrence alone, the least destructive) is chosen. */
  async function openScope(kind: "edit" | "delete") {
    if (!counts) {
      busy = true;
      await loadScopes();
      busy = false;
      if (!counts) {
        formError = "error_generic";
        return;
      }
    }
    scopeKind = kind;
    chosen = "occurrence";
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
  let occurrenceFields: { date: string; description: string; account: string; amount: number | null; filing: Filing; payeeId: string | null; estimated: boolean; repeat: typeof repeatFields; source: string; target: string } | null = null;

  function startRuleEditor() {
    if (!schedule || !upcoming) return;
    // The Recurrences page opens the editor of a Schedule of transfers without an occurrence: the dialog turns to transfer mode.
    if (schedule.targetAccountId) mode = "transfer";
    occurrenceFields = { date, description, account, amount, filing, payeeId, estimated, repeat: repeatFields, source, target };
    date = upcoming.from;
    description = schedule.description ?? "";
    account = schedule.accountId;
    if (asTransfer) {
      source = schedule.accountId;
      target = schedule.targetAccountId ?? "";
    }
    amount = schedule.amount;
    filing = { categoryId: schedule.categoryId, subcategoryId: schedule.subcategoryId };
    payeeId = schedule.payeeId;
    estimated = schedule.estimated;
    cleared = false;
    repeatFields = ruleFieldsOfSchedule(schedule);
    errors = [];
    formError = null;
    repeatSubmitted = false;
    ruleMode = true;
    void tick().then(() => document.getElementById(fieldIds.amount)?.focus());
  }

  function leaveRuleEditor() {
    if (!occurrenceFields) return;
    ({ date, description, account, amount, filing, payeeId, estimated, source, target } = occurrenceFields);
    repeatFields = occurrenceFields.repeat;
    cleared = initial?.cleared ?? false;
    errors = [];
    formError = null;
    ruleMode = false;
    void tick().then(() => document.getElementById(fieldIds.amount)?.focus());
  }

  async function loadCategories() {
    const tree = (await fetchCategories(workspaceId).catch(() => null))?.categories ?? null;
    if (tree) categories = tree;
    return tree;
  }

  /** The server says a level of the choice is gone: drop it, reload the tree, keep every other field. */
  async function dropGoneLevel(code: string) {
    if (code === "category_gone") filing = NOT_FILED;
    else filing = { categoryId: filing.categoryId, subcategoryId: null };
    const tree = await loadCategories();
    if (tree) filing = reconcileFiling(filing, tree);
  }

  /** The server says the payee is gone: drop the choice, reload the list, keep every other field. */
  async function dropGonePayee() {
    payeeId = null;
    const fresh = await fetchPayees(workspaceId).catch(() => null);
    if (fresh) payees = fresh;
  }

  /**
   * The server refuses an operation with neither description nor payee: the payee of the form may be the one that was
   * deleted meanwhile (the selector still shows it). Reload the list and clear the choice if it is gone.
   */
  async function dropPayeeIfGone() {
    if (!payeeId) return;
    const fresh = await fetchPayees(workspaceId).catch(() => null);
    if (!fresh) return;
    payees = fresh;
    if (!fresh.some((p) => p.id === payeeId)) payeeId = null;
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
    if (amount !== null) amount = Math.abs(amount);
  }

  async function saveTransfer() {
    const fields = { date, description, sourceId: source, targetId: target, amount, cleared, estimated };
    errors = validateTransferForm(fields, accounts);
    repeatSubmitted = true;
    if (errors.length) return focusFirstError();
    if (repeatErrors.length) {
      await tick();
      return document.getElementById(repeatIds[repeatErrors[0].field])?.focus();
    }
    if (ruleMode) return saveTransferRule();
    // An occurrence is saved through its scope: the choice comes first.
    if (occurrence && view === "form") return openScope("edit");
    return submitTransfer(occurrence ? chosen : null);
  }

  /** Writes the transfer form: `scope` is set for an occurrence (the dialog has gone through the scope step). */
  async function submitTransfer(scope: Scope | null) {
    const fields = { date, description, sourceId: source, targetId: target, amount, cleared, estimated };
    const changes = initialTransfer ? transferChanges(fields, initialTransfer) : null;
    const rule = repeating ? repeatBody(repeatFields, estimated) : null;
    if (changes && Object.keys(changes).length === 0 && !rule) return dialog.close();
    busy = true;
    let out: Awaited<ReturnType<typeof createTransfer>>;
    let occurrenceCount: number | undefined;
    try {
      if (initialTransfer) {
        out = Object.keys(changes!).length > 0 ? await updateTransfer(workspaceId, initialTransfer.id, scope ? scopeBody(changes!, scope, today) : changes!) : { transfer: { ...initialTransfer, sourceOperationId: occurrenceId ?? "", targetOperationId: "" } };
        if (rule && !("code" in out)) {
          const made = await repeatTransfer(workspaceId, initialTransfer.id, rule);
          if ("code" in made) out = made;
          else occurrenceCount = made.occurrenceCount;
        }
      } else {
        out = await createTransfer(workspaceId, rule ? { ...transferPayload(fields), repeat: rule } : transferPayload(fields));
        if (rule && !("code" in out)) occurrenceCount = createdSlots(repeatFields, date, today).length;
      }
    } catch {
      out = { code: "network" };
    } finally {
      busy = false;
    }
    if ("code" in out) return showError(out.code);
    let message: string | undefined;
    if (scope === "occurrence" && out.transfer.exception && !occurrence?.exception) message = m.recur_toast_exception();
    else if (scope === "following" || scope === "upcoming") message = updatedText(chosenCount);
    ontransfersaved?.(out.transfer, !initialTransfer, occurrenceCount, message);
    dialog.close();
  }

  /** The rule editor of a recurring transfer: the content, the rule and the default of the upcoming occurrences, in one write on the Schedule. */
  async function saveTransferRule() {
    if (!schedule || !upcoming) return;
    busy = true;
    const content = { sourceAccountId: source, targetAccountId: target, amount: amount as number, description: description.trim() || null };
    let out: Awaited<ReturnType<typeof updateSchedule>>;
    try {
      out = await updateSchedule(workspaceId, schedule.id, scheduleBody(content, repeatFields, estimated, date === upcoming.from ? undefined : date, today));
    } catch {
      out = { code: "network" };
    } finally {
      busy = false;
    }
    if ("code" in out) return showError(out.code);
    if (initialTransfer) ontransfersaved?.({ ...initialTransfer, sourceOperationId: occurrenceId ?? "", targetOperationId: "" }, false, undefined, updatedText(upcoming.count, out.detached), true);
    else onrulesaved?.(updatedText(upcoming.count, out.detached));
    dialog.close();
  }

  async function removeTransfer() {
    if (!initialTransfer || busy) return;
    if (occurrence) return void openScope("delete");
    busy = true;
    let code: string | null;
    try {
      code = await deleteTransfer(workspaceId, initialTransfer.id);
    } catch {
      code = "network";
    } finally {
      busy = false;
    }
    if (code && code !== "transfer_not_found") {
      formError = transferErrorKey(code).key;
      return;
    }
    ontransferdeleted?.();
    dialog.close();
  }

  /** The deletion of an occurrence of a recurring transfer, with the scope chosen: one occurrence offers the undo, several say how many went. */
  async function removeTransferScoped() {
    if (!initialTransfer || busy) return;
    busy = true;
    let out: Awaited<ReturnType<typeof deleteTransferOccurrence>>;
    try {
      out = await deleteTransferOccurrence(workspaceId, initialTransfer.id, chosen, today);
    } catch {
      out = { code: "network" };
    } finally {
      busy = false;
    }
    if ("code" in out && out.code !== "transfer_not_found") return showError(out.code);
    const count = "code" in out ? 1 : out.deleted;
    const undo = chosen === "occurrence" && initialTransfer.scheduleId && initialTransfer.slot
      ? { body: transferPayload(transferFields(initialTransfer)), restore: { scheduleId: initialTransfer.scheduleId, slot: initialTransfer.slot, exception: initialTransfer.exception === true } }
      : undefined;
    ontransferdeleted?.({ count, undo });
    dialog.close();
  }

  /** Shows the errors of a failed write: back on the form when a field is to blame. */
  async function showError(code: string) {
    const scoped = scopeErrorKey(code);
    if (scoped) {
      if (scoped.field) {
        view = "form";
        errors = [{ field: scoped.field, key: scoped.key }];
        return focusFirstError();
      }
      formError = scoped.key;
      return;
    }
    const repeatError = repeatErrorKey(code);
    if (repeatError?.field === "date") {
      view = "form";
      errors = [{ field: "date", key: repeatError.key }];
      return focusFirstError();
    }
    if (repeatError?.field) {
      view = "form";
      repeatSubmitted = true;
      formError = repeatError.key;
      await tick();
      return document.getElementById(repeatIds[repeatError.field])?.focus();
    }
    if (repeatError) {
      formError = repeatError.key;
      return;
    }
    if (asTransfer) {
      const failed = transferErrorKey(code);
      if (failed.field) {
        view = "form";
        errors = [{ field: failed.field, key: failed.key }];
      } else formError = failed.key;
      return focusFirstError();
    }
    const { field, key } = operationErrorKey(code);
    if (field === "category") await dropGoneLevel(code);
    if (field === "payee") await dropGonePayee();
    if (code === "description_or_payee_required") await dropPayeeIfGone();
    if (field) {
      view = "form";
      errors = [{ field, key }];
    } else formError = key;
    return focusFirstError();
  }

  /** The rule editor's save: the content, the rule and the default of the upcoming occurrences, in one write on the Schedule. */
  async function saveRule(fields: Parameters<typeof validateOperationForm>[0]) {
    if (!schedule || !upcoming) return;
    busy = true;
    const { date: _date, cleared: _cleared, ...content } = operationPayload(fields, { categoryId: schedule.categoryId, subcategoryId: schedule.subcategoryId, payeeId: schedule.payeeId, description: schedule.description, estimated: schedule.estimated });
    let out: Awaited<ReturnType<typeof updateSchedule>>;
    try {
      out = await updateSchedule(workspaceId, schedule.id, scheduleBody(content, repeatFields, estimated, date === upcoming.from ? undefined : date, today));
    } catch {
      out = { code: "network" };
    } finally {
      busy = false;
    }
    if ("code" in out) return showError(out.code);
    if (initial) onsaved(initial, false, undefined, updatedText(upcoming.count, out.detached), true);
    else onrulesaved?.(updatedText(upcoming.count, out.detached));
    dialog.close();
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    formError = null;
    if (view === "scope") return confirmScope();
    if (asTransfer) return saveTransfer();
    const fields = { date, description, accountId: account, amount, negative: false, cleared, estimated, filing, payeeId };
    formError = null;
    errors = validateOperationForm(fields);
    repeatSubmitted = true;
    if (errors.length) return focusFirstError();
    if (repeatErrors.length) {
      await tick();
      return document.getElementById(repeatIds[repeatErrors[0].field])?.focus();
    }
    if (ruleMode) return saveRule(fields);
    // An occurrence is saved through its scope: the choice comes first.
    if (occurrence && view === "form") return openScope("edit");
    return submit(occurrence ? chosen : null);
  }

  /** The scope step's confirmation: the save of the form, or the deletion, with the scope chosen. */
  async function confirmScope() {
    if (scopeKind === "delete") {
      if (asTransfer) return removeTransferScoped();
      if (!initial) return;
      ondelete?.(initial, { scope: chosen, today });
      dialog.close();
      return;
    }
    return asTransfer ? submitTransfer(chosen) : submit(chosen);
  }

  /** Writes the form: `scope` is set for an occurrence (the dialog has gone through the scope step). */
  async function submit(scope: Scope | null) {
    const fields = { date, description, accountId: account, amount, negative: false, cleared, estimated, filing, payeeId };
    busy = true;
    const rule = repeating ? repeatBody(repeatFields, estimated) : null;
    let out: Awaited<ReturnType<typeof createOperation>>;
    let occurrenceCount: number | undefined;
    try {
      out = initial
        ? await updateOperation(workspaceId, initial.id, scopeBody(operationPayload(fields, { categoryId: initial.categoryId, subcategoryId: initial.subcategoryId, payeeId: initial.payeeId, description: initial.description, estimated: initial.estimated }), scope, today))
        : await createOperation(workspaceId, rule ? { ...operationPayload(fields), repeat: rule } : operationPayload(fields));
      if (rule && initial && !("code" in out)) {
        const made = await repeatOperation(workspaceId, initial.id, rule);
        if ("code" in made) out = made;
        else occurrenceCount = made.occurrenceCount;
      } else if (rule && !("code" in out)) occurrenceCount = createdSlots(repeatFields, date, today).length;
    } catch {
      out = { code: "network" };
    } finally {
      busy = false;
    }
    if ("code" in out) return showError(out.code);
    let message: string | undefined;
    if (scope === "occurrence" && out.operation.exception && !occurrence?.exception) message = m.recur_toast_exception();
    else if (scope === "following" || scope === "upcoming") message = updatedText(chosenCount);
    onsaved(out.operation, !initial, occurrenceCount, message);
    dialog.close();
  }

  /** Ticking "Pointée" on an estimated item sends the person to the amount: saving confirms it as it stands. */
  function pointedChanged(next: boolean) {
    cleared = next;
    if (next && storedEstimated) document.getElementById(fieldIds.amount)?.focus();
  }

  function remove() {
    if (initialTransfer) return void removeTransfer();
    if (!initial) return;
    if (occurrence) return void openScope("delete");
    ondelete?.(initial);
    dialog.close();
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
      <h2 id="operation-dialog-title" class="m-0 text-xl">{view === "scope" ? (scopeKind === "delete" ? m.recur_scope_title_delete() : m.recur_scope_title_edit()) : ruleMode ? m.recur_rule_title() : asTransfer ? (initialTransfer ? m.transfer_dialog_edit_title() : m.transfer_dialog_new_title()) : initial ? m.operation_dialog_edit_title() : m.operation_dialog_new_title()}</h2>
      <button type="button" class="sheet-close" aria-label={m.operation_close()} onclick={() => dialog.close()}>×</button>
    </header>

    {#if view === "scope" && (initial || initialTransfer)}
      <div class="sheet-body" data-testid="scope-step">
        <p class="sheet-wide m-0 font-semibold [overflow-wrap:anywhere]">{initial ? operationText(initial) : initialTransfer?.description?.trim() || m.xfer_row_label()}</p>
        <fieldset class="sheet-wide scope-fieldset">
          <legend class="label mb-2 p-0">{m.recur_scope_legend()}</legend>
          {#each options as option (option.scope)}
            <label class="scope-card" class:scope-disabled={option.disabled}>
              <input type="radio" name="recur-scope" class="scope-radio" value={option.scope} bind:group={chosen} disabled={option.disabled} />
              <span class="scope-title">{scopeText(`recur_scope_${option.scope}`)}</span>
              <span class="scope-count">{option.disabled ? m.recur_scope_count_none() : countText(option.count)}</span>
              <span class="scope-help">{scopeText(`recur_scope_${option.scope}_${scopeKind}`)}</span>
            </label>
          {/each}
        </fieldset>
        <p class="sheet-wide scope-statement" class:scope-statement-danger={scopeKind === "delete"} role="status" data-testid="scope-statement">
          {scopeText(`recur_scope_statement_${scopeKind}_${chosenCount === 1 ? "one" : "many"}`, chosenCount)}
        </p>
        {#if formError}<p class="sheet-wide alert alert-danger" role="alert">{text(formError)}</p>{/if}
      </div>
    {/if}

    {#if ruleLoading}<p class="sheet-body m-0 text-ink-muted" role="status">{m.recur_page_loading()}</p>{/if}
    <div class="sheet-body" style:display={view === "scope" || ruleLoading ? "none" : undefined}>
      {#if cleared && storedEstimated && !ruleMode}
        <p class="sheet-wide note-banner" role="note" data-testid="estimated-point-note">{m.estimated_dialog_point_note()}</p>
      {/if}
      {#if !editing}
        <fieldset class="sheet-wide mode-switch" data-testid="operation-mode">
          <legend class="label mb-2 p-0">{m.transfer_mode_label()}</legend>
          <div class="mode-options">
            <label class="mode-option">
              <input type="radio" name="operation-mode" value="operation" class="sr-only" checked={!asTransfer} onchange={() => choose("operation")} />
              <span>{m.transfer_mode_operation()}</span>
            </label>
            <label class="mode-option">
              <input type="radio" name="operation-mode" value="transfer" class="sr-only" checked={asTransfer} onchange={() => choose("transfer")} />
              <span>{m.transfer_mode_transfer()}</span>
            </label>
          </div>
        </fieldset>
      {/if}

      <div class="sheet-wide">
        {#key `${mode}${ruleMode}`}
          <AmountInput id={fieldIds.amount} label={m.operation_field_amount()} bind:value={amount} {currency} negative={!initial && !asTransfer} unsigned={asTransfer} showEmpty={errorOf("amount") !== undefined && amount === null} />
        {/key}
        {#if errorOf("amount") && amount !== null}<p class="mt-2 text-sm text-danger" role="alert">{text(errorOf("amount")!.key)}</p>{/if}
      </div>

      {#if !asTransfer}
      <div class="sheet-wide flex flex-col gap-2">
        <div class="flex items-center justify-between gap-3">
          <label class="label" for={fieldIds.payee}>{m.payee_label()}</label>
          <a class="cpick-manage" href={payeesPath(workspaceId)}>{m.payee_manage()}</a>
        </div>
        <PayeePicker id={fieldIds.payee} {workspaceId} bind:payees bind:payeeId initialName={initial?.payeeName ?? null} recentIds={recentPayees}
          invalid={!!errorOf("payee")} describedBy={errorOf("payee") ? "operation-payee-error" : undefined} />
        {#if errorOf("payee")}<p id="operation-payee-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("payee")!.key)}</p>{/if}
      </div>
      {/if}

      <div class="sheet-wide flex flex-col gap-2">
        <label class="label" for={fieldIds.description}>{m.operation_field_description()}</label>
        <div class="relative">
          <input id={fieldIds.description} class="input pr-16" bind:value={description} autocomplete="off"
            aria-invalid={errorOf("description") ? "true" : undefined}
            aria-describedby={errorOf("description") ? "operation-description-error" : undefined}
            data-invalid={errorOf("description") ? "true" : undefined} />
          <span class="counter" data-over={description.length > DESCRIPTION_MAX} aria-hidden="true">{m.operation_description_count({ count: description.length })}</span>
        </div>
        {#if errorOf("description")}<p id="operation-description-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("description")!.key)}</p>{/if}
      </div>

      {#if !asTransfer}
      <div class="sheet-wide flex flex-col gap-2">
        <div class="flex items-center justify-between gap-3">
          <label class="label" for={fieldIds.category}>{m.catpick_label()}</label>
          <a class="cpick-manage" href={categoriesPath(workspaceId)}>{m.catpick_manage()}</a>
        </div>
        <CategoryPicker id={fieldIds.category} {workspaceId} bind:tree={categories} bind:filing {recent} {initialMark}
          invalid={!!errorOf("category")} describedBy={errorOf("category") ? "operation-category-error" : undefined} />
        {#if errorOf("category")}<p id="operation-category-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("category")!.key)}</p>{/if}
      </div>
      {:else}
      <div class="flex flex-col gap-2">
        <label class="label" for={fieldIds.source}>{m.transfer_field_source()}</label>
        <AccountPicker id={fieldIds.source} {accounts} bind:value={source}
          invalid={!!errorOf("source")} describedBy={errorOf("source") ? "transfer-source-error" : undefined} />
        {#if errorOf("source")}<p id="transfer-source-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("source")!.key)}</p>{/if}
      </div>

      <div class="flex flex-col gap-2">
        {#if noTarget}
          <span class="label">{m.transfer_field_target()}</span>
          <p id="transfer-no-target" class="m-0 text-sm text-ink" role="status" data-testid="transfer-no-target">{m.transfer_no_target()}</p>
        {:else}
          <label class="label" for={fieldIds.target}>{m.transfer_field_target()}</label>
          <AccountPicker id={fieldIds.target} accounts={targets} bind:value={target}
            invalid={!!errorOf("target")} describedBy="transfer-target-hint{errorOf('target') ? ' transfer-target-error' : ''}" />
          <p id="transfer-target-hint" class="m-0 text-sm text-ink-muted">{m.transfer_target_hint()}</p>
          {#if errorOf("target")}<p id="transfer-target-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("target")!.key)}</p>{/if}
        {/if}
      </div>
      {/if}

      <div class="flex flex-col gap-2" class:sheet-wide={asTransfer}>
        <label class="label" for={fieldIds.date}>{ruleMode ? m.recur_next_date_label() : repeating ? m.recur_first_date_label() : m.operation_field_date()}</label>
        <input id={fieldIds.date} type="date" class="input" use:datePicker bind:value={date}
          aria-invalid={errorOf("date") ? "true" : undefined}
          aria-describedby={errorOf("date") ? "operation-date-error" : undefined}
          data-invalid={errorOf("date") ? "true" : undefined} />
        {#if errorOf("date")}<p id="operation-date-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("date")!.key)}</p>{/if}
      </div>

      {#if !asTransfer}
      <div class="flex flex-col gap-2">
        <label class="label" for={fieldIds.account}>{m.operation_field_account()}</label>
        <AccountPicker id={fieldIds.account} accounts={offered} bind:value={account}
          invalid={!!errorOf("account")} describedBy="operation-account-hint{errorOf('account') ? ' operation-account-error' : ''}" />
        {#if initial}<p id="operation-account-hint" class="m-0 text-sm text-ink-muted">{m.operation_account_hint()}</p>{:else}<span id="operation-account-hint" hidden></span>{/if}
        {#if errorOf("account")}<p id="operation-account-error" class="m-0 text-sm text-danger" role="alert">{text(errorOf("account")!.key)}</p>{/if}
      </div>
      {/if}

      {#if ruleMode}
          <div class="sheet-wide repeat-note" data-testid="rule-scope-note">
            <p class="m-0 font-semibold">{m.recur_scope_note_title()}</p>
            {#if upcoming}<p class="m-0">{upcoming.count === 1 ? m.recur_scope_note_count_one({ date: formatDayShort(upcoming.from, locale) }) : m.recur_scope_note_count_many({ count: upcoming.count, date: formatDayShort(upcoming.from, locale) })}</p>{/if}
            <p class="m-0 text-ink-muted">{m.recur_scope_note_help()}</p>
            {#if upcoming && upcoming.exceptions > 0}<p class="m-0 text-ink-muted">{upcoming.exceptions === 1 ? m.recur_scope_note_detach_one() : m.recur_scope_note_detach_many({ count: upcoming.exceptions })}</p>{/if}
            {#if counts?.settled}<p class="m-0 text-ink-muted">{m.recur_scope_note_settled()}</p>{/if}
          </div>
          <RepeatBlock bind:on={repeatOn} bind:fields={repeatFields} start={date} {today} existing={false} errors={repeatErrors} submitted={repeatSubmitted} fixed />
        {:else if occurrence}
          <div class="sheet-wide repeat-part" data-testid="repeat-part-of">
            <span class="repeat-part-head">
              <svg class="recur-icon-start" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" aria-hidden="true"><path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.25" /><path d="M10.6 1v3h-3" /></svg>
              <span class="font-semibold">{asTransfer ? m.recur_part_of_transfer() : m.recur_part_of()}</span>
            </span>
            {#if schedule}
              <p class="repeat-rule" data-testid="repeat-part-sentence">{bannerSentence}{#if scheduleCounts}{" "}<span class="repeat-upcoming">{upcomingCount === 1 ? m.recur_banner_upcoming_one() : m.recur_banner_upcoming_many({ count: upcomingCount })}</span>{/if}</p>
            {/if}
            {#if occurrence.exception}<span class="text-sm text-ink-muted">{m.recur_exception_note()}</span>{/if}
            {#if schedule && scheduleCounts}
              {#if upcoming}
                <div class="repeat-actions">
                  <button type="button" class="btn btn-secondary" data-testid="edit-rule" onclick={startRuleEditor}>{m.recur_edit_rule()}</button>
                  <a class="repeat-all" data-testid="see-all-recurrences" href={recurrencesPath(workspaceId)}>{m.recur_see_all()}</a>
                </div>
              {:else}
                <span class="text-sm text-ink-muted">{m.recur_rule_ended()}</span>
                <div class="repeat-actions"><a class="repeat-all" data-testid="see-all-recurrences" href={recurrencesPath(workspaceId)}>{m.recur_see_all()}</a></div>
              {/if}
            {/if}
          </div>
        {:else}
          <RepeatBlock bind:on={repeatOn} bind:fields={repeatFields} start={date} {today} existing={editing} errors={repeatErrors} submitted={repeatSubmitted} transfer={asTransfer} />
        {/if}

      {#if !ruleMode}
      <label class="sheet-wide pointed-field">
        <PointingBox checked={cleared} label={m.operation_field_cleared()} onchange={pointedChanged} />
        <span class="text-ink">{m.operation_field_cleared()}</span>
      </label>
      {/if}

      <div class="sheet-wide flex flex-col">
        <label class="pointed-field">
          <span class="pointing-cell"><input type="checkbox" class="pointing-box" data-testid="operation-estimated" aria-describedby="operation-estimated-hint" bind:checked={estimated} /></span>
          <span class="text-ink">{repeating ? m.recur_estimated_label() : m.operation_field_estimated()}</span>
        </label>
        <p id="operation-estimated-hint" class="m-0 pl-[3.25rem] text-sm text-ink-muted">{repeating ? m.recur_estimated_hint() : cleared && estimated ? m.operation_estimated_hint_cleared() : m.operation_estimated_hint()}</p>
      </div>

      {#if formError}<p class="sheet-wide alert alert-danger" role="alert">{text(formError)}</p>{/if}
    </div>

    <footer class="sheet-foot">
      {#if view === "scope"}
        <button type="button" class="btn btn-secondary" onclick={backToForm}>{m.recur_scope_back()}</button>
        {#if scopeKind === "delete"}
          <button type="submit" class="btn btn-danger-solid" disabled={busy}>{chosenCount === 1 ? m.recur_scope_delete_one() : m.recur_scope_delete_many({ count: chosenCount })}</button>
        {:else}
          <button type="submit" class="btn btn-primary" disabled={busy}>{m.account_save_submit()}</button>
        {/if}
      {:else}
        {#if editing && !ruleMode}
          <button type="button" class="btn btn-danger mr-auto" onclick={remove}>{m.operation_delete()}</button>
        {/if}
        {#if ruleMode && initial}
          <button type="button" class="btn btn-secondary" onclick={leaveRuleEditor}>{m.recur_back_to_occurrence()}</button>
        {:else}
          <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>{m.account_cancel()}</button>
        {/if}
        <button type="submit" class="btn btn-primary" disabled={busy || noTarget || ruleLoading || (editRule !== undefined && !ruleMode)}>{editing ? m.account_save_submit() : m.operation_add_submit()}</button>
      {/if}
    </footer>
  </form>
</dialog>
