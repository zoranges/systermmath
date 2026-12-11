const local = ["127.0.0.1", "localhost"].includes(location.hostname);
const hosted = location.origin === "https://zoranges.xyz" || (local && location.pathname.split("/").length === 2);
const entry = document.getElementById("account-entry");
const dialog = document.getElementById("account-panel");

async function request(action, data) {
  const response = await fetch("./api/" + action, {
    method: data ? "POST" : "GET",
    headers: data ? {"Content-Type": "application/json"} : {},
    body: data ? JSON.stringify(data) : undefined,
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "账号服务暂时不可用");
  return result.user;
}

export const user = hosted ? await request("session").catch(() => undefined) : null;
export const scoped = key => user ? "account:" + user.id + ":" + key : key;

if (hosted) {
  // A tab restored from the back/forward cache must not display another user's notes.
  const refresh = async () => {
    const current = await request("session").catch(() => undefined);
    if (current !== undefined && current?.id !== user?.id) location.reload();
  };
  window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
  window.addEventListener("storage", event => {
    if (event.key === "math-session-change") location.reload();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  if (user) setInterval(() => { if (!document.hidden) refresh(); }, 60000);
}

if (entry && hosted) {
  entry.href = "#account";
  const form = dialog.querySelector("form");
  const title = dialog.querySelector("h2");
  const fields = form.querySelector("fieldset");
  const name = form.elements.username;
  const password = form.elements.password;
  const confirm = form.elements.confirmation;
  const submit = form.querySelector('[type="submit"]');
  const toggle = document.getElementById("account-toggle");
  const error = document.getElementById("account-error");
  const personal = document.getElementById("account-name");
  let pending = false;
  let registering = false;
  if (user) {
    entry.textContent = user.name;
    entry.title = user.name;
    personal.textContent = user.name;
    personal.hidden = false;
    fields.hidden = fields.disabled = toggle.hidden = true;
  }
  function render(register) {
    registering = register;
    title.textContent = user ? "我的账号" : register ? "注册账号" : "登录数海漫游";
    submit.textContent = user ? "退出登录" : register ? "注册并登录" : "登录";
    toggle.textContent = register ? "已有账号？登录" : "还没有账号？注册";
    confirm.disabled = confirm.parentElement.hidden = !register;
    password.autocomplete = register ? "new-password" : "current-password";
    password.value = confirm.value = error.textContent = "";
  }
  entry.addEventListener("click", event => {
    event.preventDefault();
    if (user === undefined) return location.reload();
    render(false);
    dialog.showModal();
    if (!user) name.focus();
  });
  if (user === undefined) entry.textContent = "重试连接";
  toggle.addEventListener("click", () => { render(!registering); name.focus(); });
  dialog.querySelector(".account-close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => form.reset());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (pending) return;
    if (!user && !name.value.trim()) {
      error.textContent = "请输入用户名";
      return name.focus();
    }
    if (!user && (Array.from(password.value).length < 7 || !password.value.trim())) {
      error.textContent = "密码至少 7 个字符，不能全为空格";
      return password.focus();
    }
    if (registering && password.value !== confirm.value) {
      error.textContent = "两次输入的密码不一致";
      return confirm.focus();
    }
    pending = submit.disabled = toggle.disabled = true;
    error.textContent = "";
    try {
      const result = await request(user ? "logout" : registering ? "register" : "login",
        user ? {} : {name: name.value.trim(), password: password.value});
      if ((await request("session"))?.id !== result?.id) throw new Error("请允许本站使用 Cookie 后重试");
      try { localStorage.setItem("math-session-change", String(Date.now())); } catch { /* private mode */ }
      location.reload();
    } catch (e) {
      error.textContent = e.name === "Error" ? e.message : "连接失败，请稍后重试";
      pending = submit.disabled = toggle.disabled = false;
    }
  });
  if (location.hash === "#account") {
    history.replaceState(null, "", location.pathname + location.search);
    if (user === null) entry.click();
  }
}
