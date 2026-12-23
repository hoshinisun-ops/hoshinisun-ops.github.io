import { names } from "./locations.js";
const el = (id) => document.getElementById(id);
const dialog = document.querySelector("dialog");
el("info").onclick = () => {
  if (document.pointerLockElement) document.exitPointerLock();
  dialog.showModal();
};
if (
  document.referrer &&
  new URL(document.referrer).origin === location.origin &&
  new URL(document.referrer).pathname === "/"
) {
  el("back").href = "/#personal";
  el("back").textContent = "←　首页";
}
el("scene").addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  document.body.classList.remove("ready");
  document.body.classList.add("failed");
  el("load").hidden = false;
  el("load").innerHTML = '三维画面已暂停。 <a href="">重新打开</a>';
});
const stops = el("stops");
const group = (k) => (["ref01", "mainGate"].includes(k) ? "north" : "centre");
const tips = {
  r802097f: "草坪旁是红色钟架，往左看，能望见创新楼。",
  square: "从高处认一认红砖楼群，再沿广场走到图书馆。",
  terrace: "两张木椅背靠花池，顺着灌木可以望向 F 座。",
  garden: "绕到 U Garden 西侧，三盆绿植排在墙边。",
  court: "从庭院看向廊下，餐桌旁留了一条穿行的路。",
  roof: "从校园北面回望，广场藏在层层楼顶之间。",
  r802183l: "绕过门厅，看看弧形服务台怎样把人引向两侧。",
  r801081b: "从红磡站方向过来，看看天桥如何接上校内走廊。",
  r803005f: "站在广场这一侧，抬头看李嘉诚楼的入口。",
};
let start = new URLSearchParams(location.search).get("view");
if (!Object.hasOwn(names, start)) start = "r802097f";
let player;
const order = [
  "r802097f",
  "square",
  "r803005f",
  "r802085r",
  "r802183l",
  "r801081b",
  "terrace",
  "garden",
  "court",
  "roof",
];
const keys = [...new Set([...order, ...Object.keys(names)])];
keys.forEach((k, i) =>
  stops.add(new Option(String(i + 1).padStart(2, "0") + "　" + names[k], k)),
);
function place(k) {
  if (group(k) !== group(start)) {
    location.replace(location.pathname + "?view=" + k);
    return;
  }
  const u = new URL(location.href);
  u.searchParams.set("view", k);
  history.replaceState(null, "", u);
  stops.value = k;
  el("name").textContent = names[k];
  el("caption").textContent = tips[k] || "";
  player?.place(k);
}
function step(d) {
  place(keys[(stops.selectedIndex + d + keys.length) % keys.length]);
}
place(start);
for (const pin of document.querySelectorAll("[data-stop]"))
  pin.onclick = () => place(pin.dataset.stop);
el("prev").onclick = () => step(-1);
el("next").onclick = () => step(1);
stops.onchange = () => place(stops.value);
try {
  const flight = await import("./light/flight.js");
  player = await flight.create(
    el("scene"),
    group(start),
    (msg) => (el("load").textContent = msg),
    () => place(stops.value),
  );
  place(stops.value);
  document.body.classList.add("ready");
  el("load").hidden = true;
} catch (err) {
  console.error(err);
  document.body.classList.add("failed");
  el("load").innerHTML =
    '暂时无法开启三维漫游。<br><a href="https://polyu-campus-walk.hoshinisun.chatgpt.site/?mode=still&view=r803005f">浏览原站静帧 ↗</a>　<a href="">重试</a>';
}
