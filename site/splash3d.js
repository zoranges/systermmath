// Saved links from the original bank used the root path and query parameters.
const params = new URLSearchParams(location.search);
const bankLink = ["mode", "scope", "q", "year", "kind", "page"].some(key => params.has(key))
  || /^#(?:q-|pq-|browse$)/u.test(location.hash);
if (bankLink) {
  const bank = new URL("./bank.html", location.href);
  bank.search = location.search;
  bank.hash = location.hash;
  location.replace(bank.href);
} else {
  import("./ocean/scene.js").catch(() => {
    document.getElementById("status").textContent = "海洋场景未能加载，仍可进入题库。";
    for (const button of document.querySelectorAll("button")) button.disabled = true;
  });
}
