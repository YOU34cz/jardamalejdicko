import { api, clearPortalSession, portalRootPath, TOKEN_KEY } from "./api.js";

const content = document.querySelector("#content");
const identity = document.querySelector("#admin-identity");
const actionDialog = document.querySelector("#action-dialog");
const secretDialog = document.querySelector("#secret-dialog");
const tabs = Array.from(document.querySelectorAll("[data-page]"));
let currentPage = "overview";

function element(tag, className = "", text = "") {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined && text !== null) item.textContent = String(text);
  return item;
}

function ensureOk(result) {
  if (result && result.ok === false) throw new Error(result.message || "The operation could not be completed.");
  return result;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function setNotice(text, type = "") {
  const notice = document.querySelector("#page-notice");
  if (!notice) return;
  notice.textContent = text;
  notice.className = `notice${type ? ` ${type}` : ""}`;
}

function heading(title, description, action = null) {
  const wrap = element("div", "page-heading");
  const copy = element("div");
  copy.append(element("h1", "", title), element("p", "", description));
  wrap.append(copy);
  if (action) wrap.append(action);
  return wrap;
}

function button(text, className, onClick, options = {}) {
  const control = element("button", className, text);
  control.type = "button";
  if (options.disabled) control.disabled = true;
  control.addEventListener("click", onClick);
  return control;
}

function makePanel(title, description, rows, columns, emptyText = "No records found.") {
  const panel = element("section", "panel");
  const panelHead = element("div", "panel-head");
  const panelCopy = element("div");
  panelCopy.append(element("h2", "", title), element("p", "", description));
  panelHead.append(panelCopy);
  panel.append(panelHead);

  const tableWrap = element("div", "table-wrap");
  if (!rows.length) {
    tableWrap.append(element("div", "empty-state", emptyText));
    panel.append(tableWrap);
    return panel;
  }

  const table = element("table");
  const thead = element("thead");
  const headerRow = element("tr");
  for (const column of columns) headerRow.append(element("th", "", column));
  thead.append(headerRow);
  const tbody = element("tbody");
  for (const row of rows) tbody.append(row);
  table.append(thead, tbody);
  tableWrap.append(table);
  panel.append(tableWrap);
  return panel;
}

function cell(primary, secondary = "") {
  const td = element("td");
  td.append(element("span", "cell-primary", primary));
  if (secondary) td.append(element("span", "cell-secondary", secondary));
  return td;
}

function badge(text, kind = "") {
  return element("span", `badge${kind ? ` ${kind}` : ""}`, text);
}

function settingsButton(onClick, label = "Open settings") {
  const control = button("⚙", "icon-button", onClick);
  control.setAttribute("aria-label", label);
  control.title = label;
  return control;
}

function openSettingsDialog(title, description, details, controls = []) {
  const panel = element("section", "dialog-form settings-dialog");
  const titleNode = element("h2", "", title);
  titleNode.id = "dialog-title";
  panel.append(titleNode, element("p", "dialog-copy", description));

  const grid = element("div", "detail-grid");
  for (const [label, value] of details) {
    const item = element("div", "detail-item");
    item.append(element("span", "detail-label", label), element("strong", "detail-value", value ?? "—"));
    grid.append(item);
  }
  panel.append(grid);

  const footer = element("div", "dialog-actions settings-actions");
  for (const control of controls) footer.append(control);
  footer.append(button("Close", "quiet-button", () => actionDialog.close()));
  panel.append(footer);
  actionDialog.replaceChildren(panel);
  actionDialog.showModal();
}

function runSettingsAction(route, body, message) {
  actionDialog.close();
  void performAction(route, body, message);
}

async function performAction(route, body, successMessage) {
  try {
    ensureOk(await api(route, { method: "POST", body }));
    await loadPage(currentPage);
    setNotice(successMessage, "success");
  } catch (error) {
    setNotice(error instanceof Error ? error.message : "The operation failed.", "error");
  }
}

function makeDialogForm({ title, description, fields, submitText, onSubmit }) {
  const form = element("form", "dialog-form");
  form.noValidate = false;
  const titleNode = element("h2", "", title);
  titleNode.id = "dialog-title";
  form.append(titleNode, element("p", "dialog-copy", description));
  const fieldArea = element("div", "dialog-fields");
  const controls = new Map();

  for (const field of fields) {
    const wrap = element("div", "field");
    const inputId = `field-${field.name}`;
    const label = element("label", "", field.label);
    label.htmlFor = inputId;
    let input;
    if (field.type === "select") {
      input = element("select");
      for (const optionData of field.options ?? []) {
        const option = element("option", "", optionData.label);
        option.value = optionData.value;
        input.append(option);
      }
    } else {
      input = element("input");
      input.type = field.type ?? "text";
      if (field.maxLength) input.maxLength = field.maxLength;
      if (field.min !== undefined) input.min = String(field.min);
      if (field.max !== undefined) input.max = String(field.max);
      if (field.step !== undefined) input.step = String(field.step);
      if (field.value !== undefined) input.value = String(field.value);
      if (field.placeholder) input.placeholder = field.placeholder;
    }
    input.id = inputId;
    input.name = field.name;
    input.required = Boolean(field.required);
    if (field.autocomplete) input.autocomplete = field.autocomplete;
    wrap.append(label, input);
    if (field.hint) wrap.append(element("span", "cell-secondary", field.hint));
    fieldArea.append(wrap);
    controls.set(field.name, input);
  }
  form.append(fieldArea);

  const errorMessage = element("p", "form-message error");
  errorMessage.setAttribute("role", "status");
  errorMessage.setAttribute("aria-live", "polite");
  form.append(errorMessage);

  const footer = element("div", "dialog-actions");
  const cancel = button("Cancel", "quiet-button", () => actionDialog.close());
  const submit = element("button", "primary-button", submitText);
  submit.type = "submit";
  footer.append(cancel, submit);
  form.append(footer);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit.disabled = true;
    errorMessage.textContent = "";
    try {
      const values = Object.fromEntries(new FormData(form).entries());
      const outcome = await onSubmit(values);
      actionDialog.close();
      if (outcome?.refresh) {
        await loadPage(currentPage);
        if (outcome.notice) setNotice(outcome.notice, "success");
      }
      if (outcome?.secret) showSecret(outcome.secretTitle, outcome.secretDescription, outcome.secret);
    } catch (error) {
      errorMessage.textContent = error instanceof Error ? error.message : "The operation failed.";
      submit.disabled = false;
    }
  });

  actionDialog.replaceChildren(form);
  actionDialog.showModal();
  controls.values().next().value?.focus();
}

function showSecret(title, description, secret, onDone = null) {
  const form = element("div", "dialog-form");
  const titleNode = element("h2", "", title);
  titleNode.id = "secret-title";
  const secretValue = element("code", "secret-value", secret);
  secretValue.tabIndex = 0;
  const message = element("p", "form-message", "This value is shown once. Copy it now and store it safely.");
  const actions = element("div", "copy-row");
  const copyButton = button("Copy", "secondary-button", async () => {
    try {
      await navigator.clipboard.writeText(secret);
      message.textContent = "Copied to clipboard.";
      message.className = "form-message success";
    } catch {
      message.textContent = "Select the value above and copy it manually.";
      message.className = "form-message error";
      secretValue.focus();
    }
  });
  const doneButton = button("Done", "primary-button", () => {
    secretDialog.close();
    if (onDone) onDone();
  });
  actions.append(copyButton, doneButton);
  form.append(titleNode, element("p", "dialog-copy", description), secretValue, message, actions);
  secretDialog.replaceChildren(form);
  secretDialog.showModal();
  secretValue.focus();
}

function expiryForApi(localDateTime) {
  if (!localDateTime) return null;
  const parsed = new Date(localDateTime);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function createUserDialog() {
  makeDialogForm({
    title: "Create user",
    description: "Enter an invite code or leave it blank to generate one. New custom codes are added automatically; no prior invite setup is needed.",
    submitText: "Create account",
    fields: [
      { name: "username", label: "Username", required: true, maxLength: 32, placeholder: "3–32 letters, numbers, or underscores" },
      { name: "inviteCode", label: "Invite code (optional)", maxLength: 64, placeholder: "Set a custom code or leave blank", hint: "A unique code you enter is saved automatically; existing available codes are also accepted." },
    ],
    onSubmit: async (values) => {
      const result = ensureOk(await api("/admin/users", {
        method: "POST",
        body: { username: values.username.trim(), inviteCode: values.inviteCode.trim() || null },
      }));
      return {
        refresh: true,
        notice: `Created ${result.username}.`,
        secret: `Username: ${result.username}\nPassword: ${result.initial_password}\nInvite code: ${result.invite_code}`,
        secretTitle: "New account credentials",
        secretDescription: "Copy and save these values. The generated password is shown once; the invite code is recorded in the invite inventory.",
      };
    },
  });
}

function createInviteDialog() {
  makeDialogForm({
    title: "Create invite code",
    description: "Set a custom code or leave it blank for a secure server-generated value. The signed-in admin is recorded as its creator.",
    submitText: "Create code",
    fields: [
      { name: "code", label: "Code value (optional)", maxLength: 64, placeholder: "For example: FRIEND34", hint: "Use 4–64 letters, numbers, underscores, or hyphens. Leave blank to generate one." },
      { name: "maxUsages", label: "Maximum account creations", type: "number", required: true, min: 1, max: 10000, value: 1 },
      { name: "expiresAt", label: "Expires at (optional)", type: "datetime-local" },
    ],
    onSubmit: async (values) => {
      const result = ensureOk(await api("/admin/invites", {
        method: "POST",
        body: { code: values.code.trim() || null, maxUsages: Number(values.maxUsages), expiresAt: expiryForApi(values.expiresAt) },
      }));
      return { refresh: true, notice: `Created invite code ${result.code} · created by ${result.creator || `admin #${result.created_by}`}.` };
    },
  });
}

function createKeyDialog() {
  makeDialogForm({
    title: "Create license key",
    description: "The full key is returned once. Only its prefix and SHA-256 hash are stored in the database.",
    submitText: "Generate key",
    fields: [
      { name: "label", label: "Label", maxLength: 120, placeholder: "Optional note or customer name" },
      { name: "maxUsages", label: "Maximum uses", type: "number", required: true, min: 1, max: 100000, value: 1 },
      { name: "expiresAt", label: "Expires at (optional)", type: "datetime-local" },
    ],
    onSubmit: async (values) => {
      const result = ensureOk(await api("/admin/keys", {
        method: "POST",
        body: { label: values.label.trim(), maxUsages: Number(values.maxUsages), expiresAt: expiryForApi(values.expiresAt) },
      }));
      await loadPage("keys");
      setNotice("License key created.", "success");
      return {
        secret: result.key,
        secretTitle: "New license key",
        secretDescription: "Save this key now. The database stores only its hash, so the complete key cannot be shown again.",
      };
    },
  });
}

async function showOverview() {
  const summary = await api("/admin/summary");
  content.append(heading("Overview", "Account and license totals."));
  const stats = element("div", "stat-grid");
  const entries = [
    ["Total users", summary.total_users],
    ["Active users", summary.active_users],
    ["Banned users", summary.banned_users],
    ["Licensed users", summary.licensed_users],
    ["Active invite codes", summary.active_invite_codes],
    ["Active license keys", summary.active_keys],
  ];
  for (const [label, value] of entries) {
    const card = element("div", "stat-card");
    card.append(element("span", "", label), element("strong", "", value ?? 0));
    stats.append(card);
  }
  content.append(stats);
}

function openUserSettings(user) {
  const isSelf = user.username === identity.dataset.username;
  const accountState = user.is_banned ? "Banned" : user.is_active ? "Active" : "Disabled";
  const controls = [];

  if (user.is_banned) {
    controls.push(button("Unban", "secondary-button", () => {
      if (!window.confirm(`Unban ${user.username} and restore access?`)) return;
      runSettingsAction(`/admin/users/${user.id}/unban`, {}, `${user.username} was unbanned.`);
    }));
  } else {
    const ban = button("Ban", "danger-button", () => {
      if (!window.confirm(`Ban ${user.username} and revoke their active sessions?`)) return;
      const reason = window.prompt("Ban reason (optional):", "");
      if (reason === null) return;
      runSettingsAction(`/admin/users/${user.id}/ban`, { reason }, `${user.username} was banned.`);
    }, { disabled: Boolean(isSelf && user.is_admin) });
    if (isSelf && user.is_admin) ban.title = "You cannot ban your own active admin account.";
    controls.push(ban);
  }

  controls.push(button("Reset password", "quiet-button", async () => {
    if (!window.confirm(`Generate a new password for ${user.username} and revoke their sessions?`)) return;
    try {
      const result = ensureOk(await api(`/admin/users/${user.id}/reset-password`, { method: "POST" }));
      if (isSelf) {
        actionDialog.close();
        showSecret(
          "New admin password",
          "Your current admin session has been revoked. Save this password, then sign in again.",
          result.initial_password,
          () => {
            clearPortalSession();
            window.location.replace(`${portalRootPath()}login/`);
          },
        );
        return;
      }
      actionDialog.close();
      await loadPage(currentPage);
      setNotice(`Password reset for ${result.username}.`, "success");
      showSecret(`New password for ${result.username}`, "This password is shown once. The user's sessions have been revoked.", result.initial_password);
    } catch (error) {
      actionDialog.close();
      setNotice(error instanceof Error ? error.message : "Password reset failed.", "error");
    }
  }));

  if (Number(user.hwid_count) > 0) {
    controls.push(button("Reset device", "quiet-button", () => {
      if (!window.confirm(`Clear ${user.username}'s registered device and revoke its loader session?`)) return;
      runSettingsAction(`/admin/users/${user.id}/reset-device`, {}, `Device lock cleared for ${user.username}.`);
    }));
  }
  if (Number(user.license_count) > 0) {
    const enable = !user.license_active;
    controls.push(button(enable ? "Restore license" : "Revoke license", enable ? "secondary-button" : "quiet-button", () => {
      if (!window.confirm(`${enable ? "Restore" : "Revoke"} ${user.username}'s license access?`)) return;
      runSettingsAction(`/admin/users/${user.id}/license/${enable ? "enable" : "disable"}`, {},
        `License access ${enable ? "restored" : "revoked"} for ${user.username}.`);
    }));
  }

  openSettingsDialog(`Account · ${user.username}`, "Account information and management actions.", [
    ["User ID", `#${user.id}`],
    ["Account type", user.is_admin ? "Admin" : "User"],
    ["Status", accountState],
    ["Ban reason", user.ban_reason || "—"],
    ["Invite code", user.invite_code || "—"],
    ["License", user.license_active ? `Active · ${user.license_count} redemption(s)` : `Inactive · ${user.license_count} redemption(s)`],
    ["Registered devices", user.hwid_count ?? 0],
    ["Created", formatDate(user.created_at)],
    ["Last login", formatDate(user.last_login_at)],
  ], controls);
}

async function showUsers() {
  const users = await api("/admin/users");
  const create = button("Create user", "primary-button", createUserDialog);
  content.append(heading("Users", "Select a row's settings icon to view details and actions.", create));
  const notice = element("p", "notice");
  notice.id = "page-notice";
  content.append(notice);

  const search = element("input", "search-input");
  search.type = "search";
  search.placeholder = "Search ID, username, or invite";
  search.setAttribute("aria-label", "Search users");
  const panel = element("section", "panel");
  const panelHead = element("div", "panel-head");
  const panelCopy = element("div");
  panelCopy.append(element("h2", "", "Accounts"));
  panelHead.append(panelCopy, search);
  const tableWrap = element("div", "table-wrap");
  const table = element("table");
  const thead = element("thead");
  const tr = element("tr");
  for (const label of ["ID", "Account", "Status", "License", "Invite code", "Settings"]) tr.append(element("th", "", label));
  thead.append(tr);
  const tbody = element("tbody");
  const data = Array.isArray(users) ? users : [];

  function renderRows() {
    tbody.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const filtered = data.filter((user) => `${user.id} ${user.username} ${user.invite_code}`.toLowerCase().includes(query));
    if (!filtered.length) {
      const empty = element("tr");
      const td = element("td", "empty-state", query ? "No matching accounts." : "No user accounts.");
      td.colSpan = 6;
      empty.append(td);
      tbody.append(empty);
      return;
    }

    for (const user of filtered) {
      const row = element("tr");
      row.append(cell(`#${user.id}`), cell(user.username));
      const status = element("td");
      status.append(user.is_banned ? badge("Banned", "banned") : user.is_active ? badge("Active", "active") : badge("Disabled"));
      const license = element("td");
      license.append(user.license_active ? badge("Active", "active") : badge("Inactive"));
      row.append(status, license, cell(user.invite_code || "—"));
      const settings = element("td", "settings-cell");
      settings.append(settingsButton(() => openUserSettings(user), `Settings for ${user.username}`));
      row.append(settings);
      tbody.append(row);
    }
  }
  search.addEventListener("input", renderRows);
  renderRows();
  table.append(thead, tbody);
  tableWrap.append(table);
  panel.append(panelHead, tableWrap);
  content.append(panel);
}

async function showBans() {
  const users = await api("/admin/users");
  const banned = (Array.isArray(users) ? users : []).filter((user) => user.is_banned);
  content.append(heading("Ban management", "Open settings on a banned account to review its details or restore access."));
  const notice = element("p", "notice");
  notice.id = "page-notice";
  content.append(notice);

  const rows = banned.map((user) => {
    const row = element("tr");
    row.append(
      cell(`#${user.id}`),
      cell(user.username),
      cell(user.ban_reason || "No reason recorded"),
    );
    const settings = element("td", "settings-cell");
    settings.append(settingsButton(() => openUserSettings(user), `Settings for ${user.username}`));
    row.append(settings);
    return row;
  });
  content.append(makePanel("Banned accounts", "Banned accounts in the most recent user records.", rows,
    ["ID", "Account", "Ban reason", "Settings"], "No users are currently banned."));
}

async function showInvites() {
  const invites = await api("/admin/invites");
  const create = button("Create invite code", "primary-button", createInviteDialog);
  content.append(heading("Invite codes", "Create, inspect, and disable account-creation codes.", create));
  const notice = element("p", "notice");
  notice.id = "page-notice";
  content.append(notice);
  const rows = (Array.isArray(invites) ? invites : []).map((invite) => {
    const row = element("tr");
    row.append(cell(invite.code), cell(invite.creator || "Unknown creator"), cell(`${invite.usages}/${invite.max_usages}`));
    const settings = element("td", "settings-cell");
    settings.append(settingsButton(() => openInviteSettings(invite), `Settings for invite ${invite.code}`));
    row.append(settings);
    return row;
  });
  content.append(makePanel("Invite codes", "Open settings for dates, status, and actions.", rows,
    ["Code", "Created by", "Usage", "Settings"]));
}

function inviteStatus(invite) {
  if (invite.disabled) return "Disabled";
  if (invite.expires_at && new Date(invite.expires_at).getTime() <= Date.now()) return "Expired";
  return "Enabled";
}

function openInviteSettings(invite) {
  const isDisabled = Boolean(invite.disabled);
  const controls = [button("Copy code", "secondary-button", async () => {
    try {
      await navigator.clipboard.writeText(invite.code);
      setNotice(`Copied ${invite.code}.`, "success");
    } catch {
      setNotice("Clipboard unavailable; select the code to copy it.", "error");
    }
  })];
  controls.push(button(isDisabled ? "Enable code" : "Disable code", isDisabled ? "secondary-button" : "danger-button", () => {
    if (!window.confirm(`${isDisabled ? "Enable" : "Disable"} invite code ${invite.code}?`)) return;
    runSettingsAction(`/admin/invites/${invite.id}/${isDisabled ? "enable" : "disable"}`, {}, `Invite code ${invite.code} updated.`);
  }));
  openSettingsDialog(`Invite · ${invite.code}`, "Invite code details and controls.", [
    ["Code value", invite.code],
    ["Created by", `${invite.creator || "Unknown"} · User #${invite.created_by}`],
    ["Usage", `${invite.usages}/${invite.max_usages}`],
    ["Created", formatDate(invite.created_at)],
    ["Expires", formatDate(invite.expires_at)],
    ["State", inviteStatus(invite)],
  ], controls);
}

async function showKeys() {
  const keys = await api("/admin/keys");
  const create = button("Generate license key", "primary-button", createKeyDialog);
  content.append(heading("License keys", "Create and revoke keys. The full value is revealed only once.", create));
  const notice = element("p", "notice");
  notice.id = "page-notice";
  content.append(notice);
  const rows = (Array.isArray(keys) ? keys : []).map((key) => {
    const row = element("tr");
    row.append(cell(key.key_prefix, key.label || "No label"), cell(key.creator || "—"), cell(`${key.usages}/${key.max_usages}`));
    const settings = element("td", "settings-cell");
    settings.append(settingsButton(() => openKeySettings(key), `Settings for key ${key.key_prefix}`));
    row.append(settings);
    return row;
  });
  content.append(makePanel("Issued keys", "Open settings for dates, status, and actions. Full key values are never listed.", rows,
    ["Key / label", "Created by", "Usage", "Settings"]));
}

function keyStatus(key) {
  if (key.disabled) return "Disabled";
  if (key.expires_at && new Date(key.expires_at).getTime() <= Date.now()) return "Expired";
  return "Enabled";
}

function openKeySettings(key) {
  const isDisabled = Boolean(key.disabled);
  const control = button(isDisabled ? "Enable key" : "Disable key", isDisabled ? "secondary-button" : "danger-button", () => {
    if (!window.confirm(`${isDisabled ? "Enable" : "Disable"} license key ${key.key_prefix}?`)) return;
    runSettingsAction(`/admin/keys/${key.id}/${isDisabled ? "enable" : "disable"}`, {}, `Key ${key.key_prefix} updated.`);
  });
  openSettingsDialog(`License key · ${key.key_prefix}`, "License key details and controls. The full value is only shown when generated.", [
    ["Key prefix", key.key_prefix],
    ["Label", key.label || "—"],
    ["Created by", key.creator || "Unknown"],
    ["Usage", `${key.usages}/${key.max_usages}`],
    ["Created", formatDate(key.created_at)],
    ["Expires", formatDate(key.expires_at)],
    ["State", keyStatus(key)],
  ], [control]);
}

async function loadPage(page) {
  currentPage = page;
  for (const tab of tabs) {
    if (tab.dataset.page === page) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  content.replaceChildren(element("div", "loading", "Loading…"));
  try {
    content.replaceChildren();
    if (page === "overview") await showOverview();
    else if (page === "users") await showUsers();
    else if (page === "bans") await showBans();
    else if (page === "invites") await showInvites();
    else if (page === "keys") await showKeys();
    else throw new Error("Unknown admin section.");
  } catch (error) {
    content.replaceChildren(heading("Unable to load this section", "The server did not return the requested data."));
    content.append(element("p", "notice error", error instanceof Error ? error.message : "Request failed."));
    if (error instanceof Error && error.message.includes("session has expired")) {
      clearPortalSession();
      window.location.replace(`${portalRootPath()}login/`);
    }
  }
}

for (const tab of tabs) tab.addEventListener("click", () => void loadPage(tab.dataset.page));

document.querySelector("#sign-out").addEventListener("click", async (event) => {
  const control = event.currentTarget;
  control.disabled = true;
  try { await api("/logout", { method: "POST" }); } catch { /* Clear the local token even if the server is unreachable. */ }
  clearPortalSession();
  window.location.replace(`${portalRootPath()}login/`);
});

async function boot() {
  if (!sessionStorage.getItem(TOKEN_KEY)) {
    window.location.replace(`${portalRootPath()}login/`);
    return;
  }
  try {
    const session = await api("/session");
    // The database RPC only returns ok=true after verifying the user is an
    // active, unbanned admin. It intentionally does not expose is_admin.
    if (!session?.ok) throw new Error("This admin session is no longer valid.");
    identity.textContent = session.username;
    identity.dataset.username = session.username;
    await loadPage("overview");
  } catch {
    clearPortalSession();
    window.location.replace(`${portalRootPath()}login/`);
  }
}

void boot();
