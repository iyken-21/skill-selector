import { el } from "./core.js";

const LIST_MAX_HEIGHT = 280;
const selectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");

// 入力した文字で候補を絞り込み、キーやクリックで選ぶ一覧を input に付ける
function attachList(wrap, input, items, onPick) {
  const list = el("ul", "combo-list");
  list.hidden = true;
  wrap.append(list);
  list.onmousedown = (e) => e.preventDefault(); // 見出しを押しても入力欄から離れない
  let shown = [];
  let rows = []; // shown と同じ順の li（カテゴリの見出しは含まない）
  let active = 0;

  const matches = (item, words) => {
    const text = `${item.group ?? ""} ${item.label} ${item.hint ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  };

  function render() {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = items().filter((item) => matches(item, words));
    active = Math.min(active, Math.max(shown.length - 1, 0));
    list.innerHTML = "";
    rows = [];
    if (!shown.length) list.append(el("li", "combo-empty", "見つかりません"));
    shown.forEach((item, i) => {
      if (item.group && item.group !== shown[i - 1]?.group) list.append(el("li", "combo-group", item.group));
      const li = el("li", i === active ? "active" : "");
      rows.push(li);
      li.classList.toggle("selected", Boolean(item.selected));
      li.classList.toggle("in-group", Boolean(item.group));
      li.append(el(item.code ? "code" : "span", "label", item.label));
      if (item.hint) li.append(el("span", "hint", item.hint));
      li.onmousedown = (e) => {
        e.preventDefault();
        pick(i);
      };
      li.onmousemove = () => setActive(i);
      list.append(li);
    });
  }

  function setActive(i) {
    if (i === active || !shown.length) return;
    rows[active]?.classList.remove("active");
    active = (i + shown.length) % shown.length;
    const li = rows[active];
    li.classList.add("active");
    li.scrollIntoView({ block: "nearest" });
  }

  // 下に十分な余白がなければ上に開く（入力欄の上のレシピなど）
  function place() {
    const r = wrap.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    list.classList.toggle("up", below < LIST_MAX_HEIGHT && r.top > below);
  }

  function open(start = 0) {
    active = start;
    render();
    place();
    list.hidden = false;
    rows[active]?.scrollIntoView({ block: "nearest" });
  }

  function pick(i) {
    const item = shown[i];
    if (!item) return;
    list.hidden = true;
    onPick(item);
  }

  input.addEventListener("input", () => {
    active = 0;
    render();
    list.hidden = false;
  });
  input.addEventListener("mousedown", () => {
    if (document.activeElement === input && list.hidden) open();
  });
  input.addEventListener("keydown", (e) => {
    const keys = {
      ArrowDown: () => (list.hidden ? open() : setActive(active + 1)),
      ArrowUp: () => setActive(active - 1),
      Enter: () => pick(active),
      // ダイアログの中でも Esc で候補だけ閉じる（ダイアログは閉じない）
      Escape: () => (list.hidden ? input.blur() : (list.hidden = true)),
    };
    if (!keys[e.key] || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    keys[e.key]();
  });
  return { open, close: () => (list.hidden = true) };
}

// 選ぶたびに追加していく欄。items: [{ value, label, hint }]
export function combo(placeholder, items, onPick) {
  const wrap = el("div", "combo");
  const input = el("input");
  input.type = "search";
  input.placeholder = placeholder;
  input.autocomplete = "off";
  wrap.append(input);
  const list = attachList(wrap, input, () => items.map((i) => ({ ...i, code: true })), (item) => {
    input.value = "";
    onPick(item.value);
  });
  input.addEventListener("focus", () => list.open());
  input.addEventListener("blur", list.close);
  return wrap;
}

// 既存の <select> を、検索できる見た目に置き換える。
// select は隠して残すので、value・change・disabled・option の追加はそのまま使える
export function searchable(select) {
  const wrap = el("div", "combo combo-select");
  const sizer = el("span", "combo-sizer");
  const input = el("input");
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  if (select.title) wrap.title = select.title;
  wrap.append(sizer, input);
  select.hidden = true;
  select.after(wrap);

  const label = () => select.selectedOptions[0]?.text ?? "";
  // disabled の選択肢（「選ぶ…」など）は表示だけに使い、候補には出さない
  // <optgroup> の label はカテゴリの見出しになる
  const options = () =>
    [...select.options].flatMap((o, i) =>
      o.disabled ? [] : [{ value: o.value, label: o.text, group: o.parentElement.closest("optgroup")?.label, selected: i === select.selectedIndex }],
    );

  function show() {
    sizer.textContent = label() || " ";
    input.disabled = select.disabled;
    if (document.activeElement === input) return;
    // 値が空の選択肢（「レシピなし」など）は薄い文字で出す
    input.value = selectValue.get.call(select) ? label() : "";
    input.placeholder = label();
  }

  const list = attachList(wrap, input, options, (item) => {
    if (item.value !== selectValue.get.call(select)) {
      selectValue.set.call(select, item.value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    input.blur();
  });
  input.addEventListener("focus", () => {
    input.value = "";
    input.placeholder = label();
    list.open(Math.max(options().findIndex((o) => o.selected), 0));
  });
  input.addEventListener("blur", () => {
    list.close();
    show();
  });

  // コードから value を変えたときも表示を合わせる
  Object.defineProperty(select, "value", {
    configurable: true,
    get: () => selectValue.get.call(select),
    set: (v) => {
      selectValue.set.call(select, v);
      show();
    },
  });
  new MutationObserver(show).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
  show();
  return wrap;
}
