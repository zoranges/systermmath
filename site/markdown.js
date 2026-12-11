import "./assets/vendor/markdown-it.min.js";
import "./assets/katex/katex.min.js";

const md = globalThis.markdownit({ html: false, breaks: true, maxNesting: 20 });
const escape = md.utils.escapeHtml;

// Never fetch arbitrary images or allow links to executable URL schemes.
md.validateLink = url => /^https?:\/\//i.test(url);
md.renderer.rules.image = (tokens, i) => escape(tokens[i].content);
md.renderer.rules.link_open = (tokens, i, options, env, self) => {
  tokens[i].attrSet("rel", "noopener noreferrer");
  tokens[i].attrSet("target", "_blank");
  return self.renderToken(tokens, i, options);
};

function math(source, block) {
  try {
    return globalThis.katex.renderToString((block ? "" : "\\displaystyle ") + source, {
      displayMode: block, trust: false, maxExpand: 1000, maxSize: 20,
      throwOnError: true, strict: "ignore",
    });
  } catch {
    return '<code class="math-error" title="请检查公式语法">' + escape(source) + "</code>";
  }
}

// Parse delimiters as tokens so emphasis and escapes cannot corrupt TeX.
// Backticks and fenced code retain their normal Markdown semantics.
const delimiters = new Map([["$$", "$$"], ["\\[", "\\]"], ["\\(", "\\)"], ["$", "$"]]);
// A display formula can contain blank lines and apparent Markdown list markers.
md.block.ruler.before("fence", "display_math", (state, first, end, silent) => {
  const line = i => state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i]).trimEnd();
  const opener = line(first);
  if (opener !== "$$" && opener !== "\\[") return false;
  const closer = delimiters.get(opener);
  let last = first + 1;
  while (last < end && line(last) !== closer) last++;
  if (last === end) return false;
  if (silent) return true;
  const token = state.push("math", "", 0);
  token.block = true;
  token.content = state.getLines(first + 1, last, state.blkIndent, false);
  token.map = [first, last + 1];
  state.line = last + 1;
  return true;
}, {alt: ["paragraph"]});

md.inline.ruler.before("escape", "math", (state, silent) => {
  const {src, pos, posMax} = state;
  if (src[pos] !== "$" && src[pos] !== "\\") return false;
  const pair = src.slice(pos, pos + 2);
  const opener = delimiters.has(pair) ? pair : src[pos];
  const closer = delimiters.get(opener);
  if (!closer) return false;
  const start = pos + opener.length;
  for (let i = start; i + closer.length <= posMax; i++) {
    if (src.startsWith(closer, i)) {
      if (i === start) return false;
      if (!silent) {
        const token = state.push("math", "", 0);
        token.content = src.slice(start, i);
        token.block = opener === "$$" || opener === "\\[";
      }
      state.pos = i + closer.length;
      return true;
    }
    if (src[i] === "\\") i++;
    else if (opener === "$" && src[i] === "\n") return false;
  }
  return false;
});
md.renderer.rules.math = (tokens, i) => math(tokens[i].content, tokens[i].block);
const fence = md.renderer.rules.fence;
md.renderer.rules.fence = (tokens, i, ...args) => /^(?:math|latex|tex)$/i.test(tokens[i].info.trim())
  ? math(tokens[i].content, true)
  : fence(tokens, i, ...args);

export function renderMarkdown(text) {
  try {
    return md.render(text);
  } catch {
    return "<pre>" + escape(text) + "</pre>";
  }
}
