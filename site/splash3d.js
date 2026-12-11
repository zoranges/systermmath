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
  const typed = document.getElementById("splash-typed-text");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const text = "把每道真题，变成知识网络";

  if (reduced) {
    typed.textContent = text;
  } else {
    let length = 0;
    function type() {
      typed.textContent = text.slice(0, ++length);
      if (length < text.length) setTimeout(type, 55);
    }
    setTimeout(type, 460);
  }
}
