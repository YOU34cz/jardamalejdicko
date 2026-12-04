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

function actionCell(controls) {
  const td = element("td");
  const group = element("div", "row-actions");
  for (const control of controls) group.append(control);
  td.append(group);
  return td;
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

function showSecret(title, description, secret) {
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
  const doneButton = button("Done", "primary-button", () => secretDialog.close());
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

async function createUserDialog() {
  try {
    const invites = await api("/admin/invites");
    const available = Array.isArray(invites) ? invites.filter((invite) => {
      return !invite.disabled && invite.usages < invite.max_usages &&
        (!invite.expires_at || new Date(invite.expires_at).getTime() > Date.now());
    }) : [];
    if (!available.length) {
      setNotice("Create or enable an invite code before adding a user.", "error");
      return;
    }
    makeDialogForm({
      title: "Create user",
      description: "The generated 16-character password is displayed once after the account is created.",
      submitText: "Create account",
      fields: [
        { name: "username", label: "Username", required: true, maxLength: 32, placeholder: "3–32 letters, numbers, or underscores" },
        { name: "inviteCode", label: "Invite code", type: "select", required: true,
          options: available.map((invite) => ({
            value: invite.code,
            label: `${invite.code} · ${invite.usages}/${invite.max_usages} uses`,
          })) },
      ],
      onSubmit: async (values) => {
        const result = ensureOk(await api("/admin/users", {
          method: "POST",
          body: { username: values.username.trim(), inviteCode: values.inviteCode },
        }));
        await loadPage("users");
        setNotice("User created.", "success");
        return {
          secret: result.initial_password,
          secretTitle: `Initial password for ${result.username}`,
          secretDescription: `Invite code ${result.invite_code} was assigned to this account. The password cannot be retrieved after this dialog is closed.`,
        };
      },
    });
  } catch (error) {
    setNotice(error instanceof Error ? error.message : "Could not load invite codes.", "error");
  }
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
  const [summary, audits] = await Promise.all([
    api("/admin/summary"),
    api("/admin/audit"),
  ]);
  content.append(heading("Overview", "Account, access, and device status for Tobixware."));
  const stats = element("div", "stat-grid");
  const entries = [
    ["Total users", summary.total_users],
    ["Active users", summary.active_users],
    ["Banned users", summary.banned_users],
    ["Licensed users", summary.licensed_users],
    ["Active invite codes", summary.active_invite_codes],
    ["Active license keys", summary.active_keys],
    ["Known devices", summary.devices],
  ];
  for (const [label, value] of entries) {
    const card = element("div", "stat-card");
    card.append(element("span", "", label), element("strong", "", value ?? 0));
    stats.append(card);
  }
  content.append(stats, element("p", "notice", "Admin actions are checked by the database on every request."));
  const recent = (Array.isArray(audits) ? audits : []).slice(0, 8).map((audit) => {
    const row = element("tr");
    row.append(
      cell(audit.action, audit.actor ? `by ${audit.actor}` : "actor unavailable"),
      cell(audit.target_username || "—", audit.target_user_id ? `user #${audit.target_user_id}` : "no user target"),
      cell(JSON.stringify(audit.details ?? {})),
      cell(formatDate(audit.created_at)),
    );
    return row;
  });
  content.append(makePanel("Recent admin activity", "Latest recorded management actions.", recent,
    ["Action", "Target", "Details", "Time"], "No admin actions have been recorded."));
}

async function showUsers() {
  const users = await api("/admin/users");
  const create = button("Create user", "primary-button", createUserDialog);
  content.append(heading("Users", "View accounts, assigned invites, login history, and device count.", create));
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
  panelCopy.append(element("h2", "", "Latest accounts"), element("p", "", `Up to 500 recent accounts · ${Array.isArray(users) ? users.length : 0} shown`));
  panelHead.append(panelCopy, search);
  const tableWrap = element("div", "table-wrap");
  const table = element("table");
  const thead = element("thead");
  const tr = element("tr");
  for (const label of ["ID", "Account", "Status", "License", "Invite / devices", "Created / last login", "Actions"]) tr.append(element("th", "", label));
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
      td.colSpan = 7;
      empty.append(td);
      tbody.append(empty);
      return;
    }

    for (const user of filtered) {
      const row = element("tr");
      row.append(cell(`#${user.id}`), cell(user.username, user.is_admin ? "Administrator" : `Max devices: ${user.max_devices ?? 1}`));
      const status = element("td");
      status.append(user.is_banned ? badge("Banned", "banned") : user.is_active ? badge("Active", "active") : badge("Disabled"));
      if (user.ban_reason) status.append(element("span", "cell-secondary", user.ban_reason));
      const license = element("td");
      license.append(user.license_active ? badge("Active", "active") : badge("Inactive"));
      if (user.license_count > 0) {
        license.append(element("span", "cell-secondary", `${user.license_count} key redemption(s)`));
      }
      row.append(status, license, cell(user.invite_code || "—", `${user.hwid_count ?? 0} device(s)`),
        cell(formatDate(user.created_at), `Last login: ${formatDate(user.last_login_at)}`));

      const controls = [];
      if (user.is_banned) {
        controls.push(button("Unban", "secondary-button", () => {
          if (window.confirm(`Unban ${user.username}?`)) void performAction(`/admin/users/${user.id}/unban`, {}, `${user.username} was unbanned.`);
        }));
      } else {
        controls.push(button("Ban", "danger-button", () => {
          if (!window.confirm(`Ban ${user.username} and revoke their active sessions?`)) return;
          const reason = window.prompt("Ban reason (optional):", "");
          if (reason === null) return;
          void performAction(`/admin/users/${user.id}/ban`, { reason }, `${user.username} was banned.`);
        }, { disabled: Boolean(user.is_admin && user.username === identity.dataset.username) }));
      }
      controls.push(button("Reset password", "quiet-button", () => {
        if (!window.confirm(`Generate a new one-time password for ${user.username} and revoke their sessions?`)) return;
        void (async () => {
          try {
            const result = ensureOk(await api(`/admin/users/${user.id}/reset-password`, { method: "POST" }));
            await loadPage("users");
            setNotice(`Password reset for ${result.username}.`, "success");
            showSecret(`New password for ${result.username}`, "This password is shown once. The user's sessions have been revoked.", result.initial_password);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : "Password reset failed.", "error");
          }
        })();
      }, { disabled: user.username === identity.dataset.username }));
      if (user.hwid_count > 0) {
        controls.push(button("Reset device", "quiet-button", () => {
          if (!window.confirm(`Clear ${user.username}'s registered HWID and revoke its loader session? They will bind a device on their next successful login.`)) return;
          void performAction(`/admin/users/${user.id}/reset-device`, {}, `Device lock cleared for ${user.username}.`);
        }));
      }
      if (user.license_count > 0) {
        const enable = !user.license_active;
        controls.push(button(enable ? "Restore license" : "Revoke license", enable ? "secondary-button" : "quiet-button", () => {
          const verb = enable ? "restore" : "revoke";
          if (!window.confirm(`${verb[0].toUpperCase()}${verb.slice(1)} ${user.username}'s license access?`)) return;
          void performAction(`/admin/users/${user.id}/license/${enable ? "enable" : "disable"}`, {},
            `License access ${enable ? "restored" : "revoked"} for ${user.username}.`);
        }));
      }
      row.append(actionCell(controls));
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
  content.append(heading("Ban management", "Review banned accounts and restore access when appropriate."));
  const notice = element("p", "notice");
  notice.id = "page-notice";
  content.append(notice);

  const rows = banned.map((user) => {
    const row = element("tr");
    const restore = button("Unban", "secondary-button", () => {
      if (!window.confirm(`Unban ${user.username} and restore their pre-ban account status?`)) return;
      void performAction(`/admin/users/${user.id}/unban`, {}, `${user.username} was unbanned.`);
    });
    row.append(
      cell(`#${user.id}`),
      cell(user.username, user.is_admin ? "Administrator" : "User account"),
      cell(user.ban_reason || "No reason recorded", `Created ${formatDate(user.created_at)}`),
      actionCell([restore]),
    );
    return row;
  });
  content.append(makePanel("Banned accounts", `${banned.length} banned account(s) in the latest 500 users.`, rows,
    ["ID", "Account", "Ban reason", "Actions"], "No users are currently banned."));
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
    const codeCell = element("td");
    codeCell.append(element("span", "cell-primary", invite.code));
    const copy = button("Copy", "quiet-button", async () => {
      try { await navigator.clipboard.writeText(invite.code); setNotice(`Copied ${invite.code}.`, "success"); }
      catch { setNotice("Clipboard unavailable; select the code to copy it.", "error"); }
    });
    codeCell.append(copy);
    row.append(codeCell,
      cell(invite.creator || "Unknown creator", `User #${invite.created_by}`),
      cell(`${invite.usages}/${invite.max_usages}`),
      cell(formatDate(invite.created_at), `Expires: ${formatDate(invite.expires_at)}`));
    const state = element("td");
    const expired = invite.expires_at && new Date(invite.expires_at).getTime() <= Date.now();
    state.append(invite.disabled ? badge("Disabled", "disabled") : expired ? badge("Expired", "disabled") : badge("Enabled", "active"));
    row.append(state);
    const controls = [button(invite.disabled ? "Enable" : "Disable", invite.disabled ? "secondary-button" : "danger-button", () => {
      if (!window.confirm(`${invite.disabled ? "Enable" : "Disable"} invite code ${invite.code}?`)) return;
      void performAction(`/admin/invites/${invite.id}/${invite.disabled ? "enable" : "disable"}`, {}, `Invite code ${invite.code} updated.`);
    })];
    row.append(actionCell(controls));
    return row;
  });
  content.append(makePanel("Invite code inventory", "Showing up to 500 recent codes. Disabling preserves the audit trail.", rows,
    ["Code", "Created by", "Usage", "Dates", "State", "Actions"]));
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
    row.append(cell(key.key_prefix, key.label || "No label"), cell(key.creator || "—"),
      cell(`${key.usages}/${key.max_usages}`), cell(formatDate(key.created_at), `Expires: ${formatDate(key.expires_at)}`));
    const state = element("td");
    const expired = key.expires_at && new Date(key.expires_at).getTime() <= Date.now();
    state.append(key.disabled ? badge("Disabled", "disabled") : expired ? badge("Expired", "disabled") : badge("Enabled", "active"));
    row.append(state);
    row.append(actionCell([button(key.disabled ? "Enable" : "Disable", key.disabled ? "secondary-button" : "danger-button", () => {
      if (!window.confirm(`${key.disabled ? "Enable" : "Disable"} key ${key.key_prefix}?`)) return;
      void performAction(`/admin/keys/${key.id}/${key.disabled ? "enable" : "disable"}`, {}, `Key ${key.key_prefix} updated.`);
    })]));
    return row;
  });
  content.append(makePanel("Issued keys", "Showing up to 500 recent keys. Plaintext values are never listed.", rows,
    ["Key", "Created by", "Usage", "Dates", "State", "Actions"]));
}

async function showHwids() {
  const devices = await api("/admin/hwids");
  content.append(heading("HWID locks", "Device identifiers are masked; only the final 8 hash characters are shown."));
  const rows = (Array.isArray(devices) ? devices : []).map((device) => {
    const row = element("tr");
    const state = element("td");
    state.append(device.is_active ? badge("Active", "active") : badge("Inactive"));
    row.append(cell(device.username, `User #${device.user_id}`),
      cell(device.device_name || "Windows PC", `Hash suffix ····${device.hwid_suffix}`),
      cell(formatDate(device.first_seen_at), `Last seen: ${formatDate(device.last_seen_at)}`),
      state);
    return row;
  });
  content.append(makePanel("Registered devices", "Showing up to 500 recent devices. Full HWID hashes are not returned to the browser.", rows,
    ["Account", "Device", "First / last seen", "State"]));
}

async function showAudit() {
  const audits = await api("/admin/audit");
  content.append(heading("Audit log", "Recent server-recorded account and access-management actions."));
  const rows = (Array.isArray(audits) ? audits : []).map((audit) => {
    const row = element("tr");
    row.append(cell(audit.action, `by ${audit.actor || "deleted admin"}`),
      cell(audit.target_username || "—", audit.target_user_id ? `User #${audit.target_user_id}` : "No target"),
      cell(JSON.stringify(audit.details ?? {})), cell(formatDate(audit.created_at)));
    return row;
  });
  content.append(makePanel("Admin activity", "The database keeps the latest 200 entries visible here.", rows,
    ["Action", "Target", "Details", "Time"], "No activity has been recorded."));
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
    else if (page === "hwids") await showHwids();
    else if (page === "audit") await showAudit();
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
    identity.textContent = `Administrator · ${session.username}`;
    identity.dataset.username = session.username;
    await loadPage("overview");
  } catch {
    clearPortalSession();
    window.location.replace(`${portalRootPath()}login/`);
  }
}

void boot();
