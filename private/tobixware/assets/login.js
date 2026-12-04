import { api, clearPortalSession, portalRootPath, TOKEN_KEY } from "./api.js";

const form = document.querySelector("#login-form");
const usernameInput = document.querySelector("#username");
const passwordInput = document.querySelector("#password");
const submitButton = document.querySelector("#login-submit");
const message = document.querySelector("#login-message");

function showMessage(text, type = "") {
  message.textContent = text;
  message.className = `form-message${type ? ` ${type}` : ""}`;
}

const existingToken = sessionStorage.getItem(TOKEN_KEY);
if (existingToken) {
  api("/session").then(() => {
    window.location.replace(portalRootPath());
  }).catch(() => {
    clearPortalSession();
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;

  submitButton.disabled = true;
  showMessage("Verifying your account…");
  try {
    const result = await api("/login", {
      method: "POST",
      body: { username: usernameInput.value.trim(), password: passwordInput.value },
    });
    if (!result?.ok || typeof result.session_token !== "string") {
      throw new Error(result?.message || "Sign in failed.");
    }
    sessionStorage.setItem(TOKEN_KEY, result.session_token);
    passwordInput.value = "";
    showMessage("Signed in. Opening the admin panel…", "success");
    window.location.replace(portalRootPath());
  } catch (error) {
    passwordInput.value = "";
    passwordInput.focus();
    showMessage(error instanceof Error ? error.message : "Sign in failed.", "error");
    submitButton.disabled = false;
  }
});
