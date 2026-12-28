(() => {
const KEY = "site-editor", EXTRA = {};
let gh = null, editing = false, dirty = false;
const bar = el("div", { className: "editbar" }), note = el("span", {});
note.setAttribute("role", "status");
const button = (textContent, onclick) => el("button", { type: "button", textContent, onclick });
document.body.append(bar);

function ask(label, value = "", type = "text", extra = "") {
  return new Promise(done => {
    const input = el(type === "long" ? "textarea" : "input", { value });
    if (type === "password") input.type = type;
    const form = el("form", { method: "dialog" }, el("label", {}, label, input),
      el("button", { value: "ok", textContent: "OK" }), el("button", { value: "no", textContent: "Cancel", formNoValidate: true }));
    if (extra) form.append(el("button", { value: "extra", textContent: extra }));
    const box = el("dialog", { className: "ask" }, form);
    box.onclose = () => { box.remove(); done(box.returnValue === "ok" ? input.value.trim() : box.returnValue === "extra" ? EXTRA : null); };
    document.body.append(box);
    box.showModal();
  });
}

// The GitHub token is stored on this device, locked with your password
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const text64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function lockKey(password, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function api(path, method = "GET", body) {
  const r = await fetch("https://api.github.com/repos/" + gh.repo + path, { method, cache: "no-store",
    headers: { Authorization: "Bearer " + gh.token, Accept: "application/vnd.github+json" }, body: body && JSON.stringify(body) });
  if (!r.ok) throw Object.assign(new Error({ 401: "Your token is wrong or expired.", 403: "Your token needs Contents: Read and write.", 404: "Repository not found. Check the token allows this repository." }[r.status] || "GitHub error " + r.status), { status: r.status });
  return r.json();
}

// Repository, token and password, with Back to fix an earlier step
async function setup() {
  const steps = [["Your repository, like username/repository", "text"], ["Your GitHub token", "password"], ["New password (10 characters or more)", "password"]];
  const values = [gh ? gh.repo : "", gh ? gh.token : "", ""];
  for (let i = 0; i < steps.length;) {
    const value = await ask(steps[i][0], values[i], steps[i][1], i ? "Back" : "");
    if (value === null) return false;
    if (value === EXTRA) { i--; continue; }
    values[i] = value;
    if (i === 2 && value.length < 10) alert("Use at least 10 characters.");
    else if (value) i++;
  }
  const [repo, token, password] = values, old = gh;
  gh = { repo, token };
  try { await api(""); } catch (e) { gh = old; throw e; }
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await lockKey(password, salt), new TextEncoder().encode(JSON.stringify(gh)));
  localStorage.setItem(KEY, JSON.stringify({ salt: text64(salt), iv: text64(iv), data: text64(data) }));
  return true;
}

async function login() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  if (!saved) return setup();
  const password = await ask("Password", "", "password", "Forgot or change details");
  if (password === null) return false;
  if (password === EXTRA) return setup();
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(saved.iv) }, await lockKey(password, bytes(saved.salt)), bytes(saved.data));
    gh = JSON.parse(new TextDecoder().decode(plain));
  } catch (e) { alert("Wrong password."); return false; }
  return true;
}

function refresh() { renderHome(); route(); extras(); }
function changed() { dirty = true; note.textContent = "Not saved yet"; refresh(); }
const current = () => (location.hash.match(/^#prop-(\d+)$/) || [])[1] - 1;

function extras() {
  if (!editing || !PROPS[current()]) return;
  const i = current();
  detail.append(el("div", { className: "bar" },
    button("Change 3D model", () => pick(".fbx", "models", path => PROPS[i].model = path)),
    button("Delete this prop", () => {
      if (!confirm("Delete this prop?")) return;
      PROPS.splice(i, 1); location.hash = "work"; changed();
    })));
}

function pick(accept, folder, use) {
  const input = el("input", { type: "file", accept });
  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 25e6) return alert("Please use a file smaller than 25 MB.");
    const path = "assets/" + folder + "/" + Date.now() + "." + file.name.split(".").pop().toLowerCase();
    FILES[path] = file; PREVIEW[path] = URL.createObjectURL(file);
    use(path); changed();
  };
  input.click();
}

document.addEventListener("click", async e => {
  if (!editing || e.target.closest(".editbar, .ask")) return;
  const p = PROPS[current()], box = e.target.closest("[data-key]");
  if (box) {
    const key = box.dataset.key;
    pick("image/jpeg,image/png,image/webp", "images", path => key === "hero" ? SITE.hero = path : p.renders[key.slice(1)] = path);
    return;
  }
  const fields = [["h1", SITE, "name"], [".tagline", SITE, "tagline"], ["[data-text=skills]", SITE, "skills", "long"], ["[data-text=process]", SITE, "process", "long"], ["#about p", SITE, "about", "long"],
    [".contact p:nth-of-type(1)", SITE, "email"], [".contact p:nth-of-type(2)", SITE, "link"],
    [".title", p, "title"], [".intro", p, "text", "long"]];
  const hit = fields.find(f => e.target.closest(f[0]));
  if (!hit) return;
  e.preventDefault();
  const [, target, name, type] = hit;
  const value = await ask("Change " + name, target[name], type);
  if (value !== null) { target[name] = value; changed(); }
}, true);

const to64 = blob => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.split(",")[1]); r.onerror = no;
  r.readAsDataURL(blob);
});

async function save() {
  note.textContent = "Saving…";
  const branch = (await api("")).default_branch;
  const head = (await api("/git/ref/heads/" + branch)).object.sha;
  const base = (await api("/git/commits/" + head)).tree.sha;
  const used = JSON.stringify(SITE);
  const js = "const SITE = " + used + ";\nconst HERO_IMAGE = SITE.hero;\nconst PROPS = SITE.props;\n";
  const tree = [{ path: "content.js", mode: "100644", type: "blob", content: js }];
  for (const path in FILES) {
    if (!used.includes(path)) continue;
    const blob = await api("/git/blobs", "POST", { content: await to64(FILES[path]), encoding: "base64" });
    tree.push({ path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const made = await api("/git/trees", "POST", { base_tree: base, tree });
  const commit = await api("/git/commits", "POST", { message: "Update website", tree: made.sha, parents: [head] });
  await api("/git/refs/heads/" + branch, "PATCH", { sha: commit.sha });
  dirty = false;
  note.textContent = "Saved. The website updates in a few minutes.";
}

async function start() {
  try {
    if (!await login()) return;
    // Load the newest saved details, so old ones are not written back
    const file = await api("/contents/content.js");
    const line = new TextDecoder().decode(bytes(file.content.replace(/\n/g, ""))).split("\n")[0];
    const fresh = JSON.parse(line.slice("const SITE = ".length).replace(/;\s*$/, ""));
    PROPS.splice(0, PROPS.length, ...fresh.props);
    Object.assign(SITE, fresh, { props: PROPS });
    editing = true;
    document.body.classList.add("editing");
    const saveButton = button("Save", async () => {
      saveButton.disabled = true;
      try { await save(); } catch (err) { note.textContent = "Not saved. " + err.message; }
      saveButton.disabled = false;
    });
    bar.replaceChildren(note, button("Add prop", () => {
      PROPS.push({ title: "New prop", text: "Tap to describe it", renders: Array(7).fill(""), model: "" });
      changed(); location.hash = "prop-" + PROPS.length;
    }), button("Login details", async () => {
      try { if (await setup()) note.textContent = "Login details changed"; } catch (err) { alert(err.message); }
    }), saveButton, button("Close", () => { dirty = false; location.reload(); }));
    note.textContent = "Tap text or a picture to change it";
    refresh();
  } catch (err) { alert(err.message); }
}
bar.append(button("Edit", start));
addEventListener("hashchange", extras);
addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });
})();
