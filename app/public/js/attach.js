// 会話に画像を添える。選ぶ・貼り付ける・入力欄に落とすのどれでもよい。
// 添えた画像は作業フォルダの images/ に保存し、次に送る依頼と一緒にエンジンへ渡す（資料に差し込むか参考にするかは依頼文で伝える）
import { $, el, api } from "./core.js";
import { note } from "./chat.js";

const TYPES = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" };
const MAX_BYTES = 20_000_000;
const MAX_COUNT = 10;

let images = []; // { path, url }
const pending = new Set(); // 保存中の Promise

function render() {
  const box = $("attachments");
  box.hidden = !images.length && !pending.size;
  box.replaceChildren();
  for (const img of images) {
    const chip = el("span", "attached");
    chip.title = img.path;
    const thumb = el("img");
    thumb.src = img.url;
    thumb.alt = "";
    const x = el("button", "", "×");
    x.type = "button";
    x.title = "この画像を外す（保存したファイルは残ります）";
    x.addEventListener("click", () => { URL.revokeObjectURL(img.url); images = images.filter((i) => i !== img); render(); });
    chip.append(thumb, el("span", "", img.path.replace(/^images\//, "")), x);
    box.append(chip);
  }
  if (pending.size) box.append(el("span", "attached busy", `保存中 ${pending.size} 枚…`));
}

// 貼り付けた画像は「image.png」のような名前しかないので、日時の名前にする
function nameOf(file) {
  const generic = !file.name || /^image\.\w+$/i.test(file.name);
  if (!generic) return file.name;
  const t = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `pasted-${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}${TYPES[file.type]}`;
}

const base64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

function add(files) {
  const list = [...files].filter((f) => f.type.startsWith("image/"));
  for (const file of list) {
    if (!TYPES[file.type]) { note(`${file.name || "画像"} は添えられません。PNG・JPEG・GIF・WebP にしてください`, true); continue; }
    if (file.size > MAX_BYTES) { note(`${file.name} は大きすぎます（20MB まで）`, true); continue; }
    if (images.length + pending.size >= MAX_COUNT) { note(`一度に添えられる画像は ${MAX_COUNT} 枚までです`, true); break; }
    const job = base64(file)
      .then((data) => api.post("/attach", { name: nameOf(file), data }))
      .then(({ path }) => { images = [...images, { path, url: URL.createObjectURL(file) }]; })
      .catch((e) => note(`画像を添えられませんでした: ${e.message || e}`, true))
      .finally(() => { pending.delete(job); render(); });
    pending.add(job);
  }
  render();
  return list.length > 0;
}

// 保存中の画像を待ってから、添えた画像のパスを渡して外す
export async function takeImages() {
  await Promise.all(pending);
  const paths = images.map((i) => i.path);
  for (const i of images) URL.revokeObjectURL(i.url);
  images = [];
  render();
  return paths;
}

export const hasImages = () => images.length > 0 || pending.size > 0;

export function initAttach() {
  const picker = $("attachInput");
  picker.accept = Object.keys(TYPES).join(",");
  $("attachBtn").addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => { add(picker.files); picker.value = ""; $("input").focus(); });
  $("input").addEventListener("paste", (e) => {
    if (add(e.clipboardData?.files ?? [])) e.preventDefault(); // 画像だけを受け取り、文字の貼り付けはそのまま
  });
  const form = $("form");
  form.addEventListener("dragover", (e) => {
    if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
    e.preventDefault();
    form.classList.add("dropping");
  });
  form.addEventListener("dragleave", (e) => { if (!form.contains(e.relatedTarget)) form.classList.remove("dropping"); });
  form.addEventListener("drop", (e) => {
    form.classList.remove("dropping");
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    add(e.dataTransfer.files);
  });
}
